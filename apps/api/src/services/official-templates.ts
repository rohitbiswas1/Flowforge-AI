import { prisma } from '@flowforge/database';
import { OFFICIAL_TEMPLATE_SPECS, type OfficialTemplateSpec } from '@flowforge/shared';

export { OFFICIAL_TEMPLATE_SPECS, type OfficialTemplateSpec };
export const OFFICIAL_TEMPLATES = OFFICIAL_TEMPLATE_SPECS;

let inFlightSeed: Promise<void> | null = null;

/**
 * Ensures all canonical official templates exist and match the current spec.
 * Safe and idempotent across concurrent requests and repeated GET calls.
 */
export async function ensureOfficialTemplatesSeeded(): Promise<void> {
  if (inFlightSeed) {
    await inFlightSeed;
    return;
  }

  inFlightSeed = (async () => {
    const canonicalSlugs = OFFICIAL_TEMPLATE_SPECS.map((t) => t.slug);
    const existing = await prisma.template.findMany({
      where: { isOfficial: true },
      select: { slug: true, title: true, description: true },
    });

    const hasExactSet =
      existing.length === OFFICIAL_TEMPLATE_SPECS.length &&
      OFFICIAL_TEMPLATE_SPECS.every((tpl) =>
        existing.some(
          (row) => row.slug === tpl.slug && row.title === tpl.title && row.description === tpl.description,
        ),
      );

    if (hasExactSet) {
      return;
    }

    await prisma.template.deleteMany({
      where: {
        isOfficial: true,
        slug: { notIn: canonicalSlugs },
      },
    });

    for (const tpl of OFFICIAL_TEMPLATE_SPECS) {
      await prisma.template.upsert({
        where: { slug: tpl.slug },
        update: {
          title: tpl.title,
          description: tpl.description,
          category: tpl.category,
          graphJson: tpl.graphJson as object,
          requiredIntegrations: tpl.requiredIntegrations,
          unimplementedNodes: tpl.unimplementedNodes,
          isOfficial: true,
        },
        create: {
          slug: tpl.slug,
          title: tpl.title,
          description: tpl.description,
          category: tpl.category,
          graphJson: tpl.graphJson as object,
          requiredIntegrations: tpl.requiredIntegrations,
          unimplementedNodes: tpl.unimplementedNodes,
          isOfficial: true,
        },
      });
    }
  })().finally(() => {
    inFlightSeed = null;
  });

  await inFlightSeed;
}
