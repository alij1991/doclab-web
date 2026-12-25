import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// /guides — long-form how-to articles (Markdown in src/content/guides).
const guides = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/guides' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    tool: z.string(), // primary related tool href, e.g. /merge-pdf
    toolLabel: z.string(), // CTA label
    readMins: z.number(),
    pubDate: z.coerce.date(),
    updated: z.coerce.date().optional(), // when its steps and facts were last gone over
  }),
});

export const collections = { guides };
