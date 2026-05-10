import { z } from 'zod';
import dotenv from 'dotenv';

/**
 * En `production` (p. ej. ECS) el orquestador inyecta variables en `process.env`;
 * no hace falta (ni conviene) depender de un archivo `.env` en la imagen.
 * En desarrollo/test cargamos `.env` desde el repo.
 */
if (process.env.NODE_ENV !== 'production') {
  dotenv.config();
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  PORT: z.string().transform(Number).default('3000'),
  DATABASE_URL: z.string().url(),
  AWS_REGION: z.string().min(1).default('us-east-1'),
  AWS_ACCESS_KEY_ID: z.string().min(1),
  AWS_SECRET_ACCESS_KEY: z.string().min(1),
  SQS_QUEUE_URL: z.string().url().optional(),
});

const env = envSchema.parse(process.env);

export default env;
