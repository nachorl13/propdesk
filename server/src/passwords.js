// Hash de contraseñas con scrypt (incluido en Node, sin dependencias nativas).
// Formato: scrypt$N$r$p$salt$hash (base64url). Permite subir el costo en el futuro.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const N = 2 ** 15, r = 8, p = 1, LEN = 64;
const maxmem = 128 * N * r * 2;

export async function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(plain.normalize('NFKC'), salt, LEN, { N, r, p, maxmem });
  return ['scrypt', N, r, p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

const DUMMY = 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$' + 'A'.repeat(86);

// Siempre calcula un hash (aunque el usuario no exista) para no filtrar por tiempo de respuesta qué emails están registrados.
export async function verifyPassword(plain, stored) {
  const [alg, n, rr, pp, salt, hash] = String(stored || DUMMY).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64url');
  const got = await scrypt(String(plain).normalize('NFKC'), Buffer.from(salt, 'base64url'), expected.length, { N: +n, r: +rr, p: +pp, maxmem: 128 * +n * +rr * 2 });
  return !!stored && crypto.timingSafeEqual(got, expected);
}

const COMMON = new Set(['1234567890', '12345678910', 'contraseña', 'contrasena', 'password123', 'qwertyuiop', '1111111111', 'abcdefghij', 'inmobiliaria', 'propdesk123']);
export function passwordProblem(pw, email = '') {
  if (typeof pw !== 'string' || pw.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (pw.length > 200) return 'La contraseña es demasiado larga.';
  if (COMMON.has(pw.toLowerCase()) || /^(.)\1+$/.test(pw)) return 'Esa contraseña es demasiado común.';
  if (email && pw.toLowerCase().includes(email.split('@')[0].toLowerCase()) && email.split('@')[0].length >= 4) return 'La contraseña no puede contener tu email.';
  return null;
}
