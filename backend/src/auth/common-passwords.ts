// Passwords of 8+ characters that guessing tools try first (worldwide and Vietnamese ones). Shorter ones are already
// refused by length. Only checked when a password is set, so existing accounts can still log in.
const COMMON = new Set(
  `12345678 123456789 1234567890 12345678910 87654321 987654321 0987654321 0123456789 01234567
  11223344 12341234 12121212 123123123 123456123 147258369 123456aa 123456ab 123456abc 123456789a a1234567 a12345678
  password password1 password12 password123 password1234 passw0rd p@ssword p@ssw0rd pass1234
  qwerty12 qwerty123 qwerty1234 qwertyui qwertyuiop 1q2w3e4r 1q2w3e4r5t 1qaz2wsx qazwsxedc q1w2e3r4 asdfghjk asdfghjkl zxcvbnm123
  abcdefgh abcd1234 abc12345 abc123456 abc@1234 abcd@1234 aa123456 aa@123456
  admin123 admin1234 admin@123 welcome1 welcome123 letmein123 iloveyou iloveyou1 sunshine princess football baseball superman trustno1
  matkhau1 matkhau12 matkhau123 matkhau1234 matkhau@123 anhyeuem anhyeuem123 emyeuanh emyeuanh123 anhnhoem khongbiet vietnam123
  demo1234 test1234 sinhvien sinhvien123 persoai123 persoai@123`.split(/\s+/),
);

/** True for a listed password (letter case ignored) or one character repeated. */
export function isCommonPassword(password: string): boolean {
  return COMMON.has(password.toLowerCase()) || /^(.)\1*$/su.test(password);
}
