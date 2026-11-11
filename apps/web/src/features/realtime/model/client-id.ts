// MQTT client ID (11.5): `${sub}-${16 lowercase hex}`, matching the authorizer's connect grant
// `client/<sub>-*`.
export const CLIENT_ID_RANDOM_BYTES = 8;

export function buildClientId(userSub: string, randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(CLIENT_ID_RANDOM_BYTES);
  const hex = Array.from(bytes.slice(0, CLIENT_ID_RANDOM_BYTES), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  return `${userSub}-${hex}`;
}
