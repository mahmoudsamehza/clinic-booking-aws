import { handle } from 'hono/aws-lambda';
import { app } from './app';

// Entry point for the Lambda Function URL (payload format 2.0).
export const handler = handle(app);
