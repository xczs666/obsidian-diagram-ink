import path from 'node:path';
import { NATIVE_NAME } from '../src/tools';
/** Native integration tests require an explicit installed tool or legacy fixture. */
export function nativeExecutable(): string { return path.resolve(process.env.DIAGRAM_INK_NATIVE || path.join('resources', NATIVE_NAME)); }
