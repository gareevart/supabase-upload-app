import {z} from 'zod';

// Plain text only. A deck never contains HTML, executable code, paths or media URLs.
const text = (limit: number) => z.string().max(limit * 2)
  .transform(value => value.replace(/[\u0000-\u001f\u007f\ud800-\udfff\ufffe\uffff]|\s+/gu, ' ').trim())
  .pipe(z.string().min(1).max(limit));
const title = text(120);
const item = z.object({heading: text(64), text: text(180)});
const slide = z.discriminatedUnion('layout', [
  z.object({layout: z.literal('cover'), title, subtitle: text(180).optional()}),
  z.object({layout: z.literal('points'), title, items: z.array(item).min(1).max(4)}),
  z.object({layout: z.literal('comparison'), title, items: z.array(item).length(2)}),
  z.object({layout: z.literal('metric'), title, value: text(30), detail: text(240)}),
  z.object({
    layout: z.literal('bars'), title, unit: text(24).optional(),
    items: z.array(z.object({label: text(50), value: z.number().nonnegative().max(1e15)})).min(2).max(5),
  }),
  z.object({layout: z.literal('statement'), title, detail: text(300)}),
]);

export const MAX_SLIDES = 20;
export const presentationSchema = z.object({
  type: z.literal('presentation'),
  version: z.literal(1),
  title,
  theme: z.enum(['blue', 'green', 'orange']).default('blue'),
  slides: z.array(slide).min(1).max(MAX_SLIDES),
});

// Add new, versioned artifact formats here. Invalid/unknown entries are skipped on read.
export const artifactSchema = z.discriminatedUnion('type', [presentationSchema]);
export type ChatArtifact = z.infer<typeof artifactSchema>;
export type ArtifactType = ChatArtifact['type'];
export type Presentation = z.infer<typeof presentationSchema>;
export type Slide = Presentation['slides'][number];
