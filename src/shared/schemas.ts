import { z } from 'zod';
import { DEFAULT_STATUS, PRIORITIES, STATUSES, USERNAME_RE } from './domain.js';

export const usernameSchema = z
  .string()
  .trim()
  .min(1, 'Username is required')
  .max(40, 'Username is too long (max 40)')
  .regex(USERNAME_RE, 'Use letters, numbers, spaces, dots, dashes or underscores');

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(s + 'T00:00:00Z')), 'Invalid date');

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => (v ? v : null));

export const taskInputSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(500, 'Title is too long (max 500)'),
  description: z.string().max(20000).nullish().transform((v) => (v && v.trim() ? v : null)),
  status: z.enum(STATUSES).default(DEFAULT_STATUS),
  priority: z.enum(PRIORITIES).default('medium'),
  assignee: optionalText(80),
  category: optionalText(200),
  link: z
    .string()
    .trim()
    .max(2000)
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^https?:\/\//i.test(v), 'Link must start with http:// or https://'),
  startDate: isoDate.nullish().transform((v) => v ?? null),
  dueDate: isoDate.nullish().transform((v) => v ?? null),
});

export const taskPatchSchema = taskInputSchema.partial().extend({
  /** Optimistic concurrency: if given, the update is rejected when the task changed meanwhile. */
  version: z.number().int().optional(),
});

export const importRowSchema = taskInputSchema.extend({ createdBy: optionalText(80) });

export const importRequestSchema = z.object({
  rows: z.array(z.unknown()).min(1).max(500),
  skipDuplicates: z.boolean().default(true),
  source: z.string().max(200).optional(),
});

