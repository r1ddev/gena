import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { productImages, productLinks, products } from "@/db/schema";
import { handleLocalGet } from "../_lib/http";

export async function GET(request: Request) {
  return handleLocalGet(request, async (userId) => {
    const [productRows, links, imageRows] = await Promise.all([
      db.select({ id: products.id, sku: products.sku, title: products.title })
        .from(products)
        .where(and(eq(products.userId, userId), eq(products.archived, false))),
      db.select({ productId: productLinks.productId, offerId: productLinks.offerId, ozonSku: productLinks.ozonSku })
        .from(productLinks)
        .where(eq(productLinks.userId, userId)),
      db.select({ productId: productImages.productId })
        .from(productImages)
        .where(eq(productImages.userId, userId)),
    ]);
    const linkByProductId = new Map(links.map((link) => [link.productId, link]));
    const productsWithImages = new Set(imageRows.map(({ productId }) => productId));

    return {
      items: productRows.map((product) => {
        const link = linkByProductId.get(product.id);
        return {
          ...product,
          offerId: link?.offerId ?? "",
          ozonSku: link?.ozonSku ?? "",
          imageUrl: productsWithImages.has(product.id) ? `/api/products/${product.id}/image` : null,
        };
      }),
    };
  });
}
