import { describe, it, expect } from 'vitest';
import { crc16ccitt, buildPixPayload, verifyPixPayload, sanitizeText } from '../src/domain/pix';

describe('CRC16-CCITT', () => {
  it('bate com o vetor conhecido: CRC de "123456789" é 0x29B1', () => {
    expect(crc16ccitt('123456789')).toBe(0x29b1);
  });

  it('CRC de string vazia é o valor inicial 0xFFFF', () => {
    expect(crc16ccitt('')).toBe(0xffff);
  });
});

describe('Payload Pix (BR Code)', () => {
  const payload = buildPixPayload({
    key: 'teste@barbearia.com.br',
    merchantName: 'Barbearia Teste',
    merchantCity: 'BRASILIA',
    amountCents: 2500,
    txid: 'BF-AB12',
  });

  it('começa com o indicador de formato 000201', () => {
    expect(payload.startsWith('000201')).toBe(true);
  });

  it('contém a chave Pix e o identificador br.gov.bcb.pix', () => {
    expect(payload).toContain('br.gov.bcb.pix');
    expect(payload).toContain('teste@barbearia.com.br');
  });

  it('contém moeda 986 (BRL) e valor formatado com 2 casas', () => {
    expect(payload).toContain('5303986');
    expect(payload).toContain('540525.00');
  });

  it('txid vai sem hífen no campo adicional', () => {
    expect(payload).toContain('BFAB12');
    expect(payload).not.toContain('BF-AB12');
  });

  it('termina com CRC16 válido (auto-verificação)', () => {
    expect(payload).toContain('6304');
    expect(verifyPixPayload(payload)).toBe(true);
  });

  it('detecta payload adulterado', () => {
    const tampered = payload.slice(0, 10) + 'X' + payload.slice(11);
    expect(verifyPixPayload(tampered)).toBe(false);
  });

  it('valor zero não inclui campo de valor (54)', () => {
    const p = buildPixPayload({
      key: 'a@b.com',
      merchantName: 'Loja',
      merchantCity: 'BRASILIA',
      amountCents: 0,
      txid: 'BF-ZZ99',
    });
    expect(p).not.toContain('5405');
    expect(verifyPixPayload(p)).toBe(true);
  });

  it('sanitizeText remove acentos e limita tamanho', () => {
    expect(sanitizeText('Barbearia do Zé Açaí', 25)).toBe('BARBEARIA DO ZE ACAI');
    expect(sanitizeText('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 25)).toHaveLength(25);
  });
});
