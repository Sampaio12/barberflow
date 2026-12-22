// Geração de payload Pix copia-e-cola (BR Code / EMV) com CRC16-CCITT real.
// Referência: Manual de Padrões para Iniciação do Pix (BCB).

/** CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF) — variante usada no BR Code. */
export function crc16ccitt(input: string): number {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc & 0xffff;
}

function field(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

/** Remove acentos e caracteres fora do padrão EMV, em maiúsculas. */
export function sanitizeText(text: string, maxLen: number): string {
  const clean = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
  return clean.slice(0, maxLen);
}

export interface PixPayloadInput {
  key: string;
  merchantName: string;
  merchantCity: string;
  amountCents: number;
  txid: string;
}

/** Monta o payload Pix copia-e-cola completo, com CRC16 ao final. */
export function buildPixPayload(input: PixPayloadInput): string {
  const txid = input.txid.replace(/[^A-Za-z0-9]/g, '').slice(0, 25) || 'BARBERFLOW';
  const merchantAccount = field('00', 'br.gov.bcb.pix') + field('01', input.key);
  const amount = (input.amountCents / 100).toFixed(2);

  let payload = '';
  payload += field('00', '01'); // Payload Format Indicator
  payload += field('26', merchantAccount); // Merchant Account Information (Pix)
  payload += field('52', '0000'); // Merchant Category Code
  payload += field('53', '986'); // Moeda: BRL
  if (input.amountCents > 0) payload += field('54', amount);
  payload += field('58', 'BR'); // País
  payload += field('59', sanitizeText(input.merchantName, 25)); // Nome do recebedor
  payload += field('60', sanitizeText(input.merchantCity, 15)); // Cidade
  payload += field('62', field('05', txid)); // Identificador da transação
  payload += '6304'; // CRC16 (marcador)
  const crc = crc16ccitt(payload).toString(16).toUpperCase().padStart(4, '0');
  return payload + crc;
}

/** Confere se o CRC16 no fim de um payload é válido. */
export function verifyPixPayload(payload: string): boolean {
  if (payload.length < 8) return false;
  const body = payload.slice(0, -4);
  const expected = crc16ccitt(body).toString(16).toUpperCase().padStart(4, '0');
  return payload.slice(-4).toUpperCase() === expected;
}
