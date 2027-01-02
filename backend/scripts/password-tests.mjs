// Password rule for registration and reset: length 8–72 bytes, no common password. No database needed.
// Run: npm run build (in backend/), then node --test backend/scripts/password-tests.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const { AuthService } = createRequire(import.meta.url)('../dist/auth/auth.service.js');
const refused = (password, message) => assert.throws(() => AuthService.checkPassword(password), message, password);

test('common passwords are refused, whatever the letter case', () => {
  for (const p of ['12345678', '123456789', 'password', 'PassWord123', 'Abc@1234', 'matkhau123', 'anhyeuem', 'demo1234']) refused(p, /quá phổ biến/);
});

test('one repeated character is refused', () => {
  for (const p of ['aaaaaaaa', '00000000', '        ']) refused(p, /quá phổ biến/);
});

test('length limits stay', () => {
  for (const p of ['1234567', 'x7'.repeat(37), 'ậ'.repeat(25)]) refused(p, /từ 8 đến 72/);
});

test('other passwords need no upper case, digit or symbol', () => {
  for (const p of ['matkhau-thu-123', 'conmeotreocaycau', '12345678x', 'aaaaaaab', 'mật khẩu của tôi']) assert.doesNotThrow(() => AuthService.checkPassword(p), p);
});
