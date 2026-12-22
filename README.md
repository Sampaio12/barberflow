# BarberFlow — Agendamento completo para barbearias

Sistema de agendamento online feito para a realidade da barbearia brasileira: o cliente marca sozinho pelo link, confirma no WhatsApp, paga sinal no Pix para segurar o horário e entra no clube de fidelidade — enquanto o dono controla agenda, caixa, comissões e relatórios num painel simples.

Sem mensalidade de plataforma, sem aplicativo para baixar, sem dependência de serviço pago: roda num único processo Node com banco SQLite embutido.

## Telas

**Página de agendamento do cliente**

![Página do cliente](print-cliente.png)

**Painel do dono**

![Painel admin](print-admin.png)

## Como rodar

Pré-requisito: **Node.js 22 ou mais novo** (usa o SQLite embutido do Node).

```bash
npm install     # instala apenas ferramentas de desenvolvimento (TypeScript + testes)
npm run seed    # cria a barbearia de demonstração
npm run build   # compila o TypeScript
npm start       # sobe o servidor
```

- Página do cliente: http://localhost:3030/
- Painel do admin: http://localhost:3030/admin
- Porta: variável `PORT` (padrão `3030`)
- Banco: `data/barberflow.db` (variável `BARBERFLOW_DB` para mudar o caminho)

### Senha do admin

Na primeira execução, a senha é a da variável `BARBERFLOW_ADMIN_PASSWORD`. Sem a variável, usa `admin123` — **apenas para desenvolvimento local**. Troque a senha em produção pela variável ou na aba Configurações do painel. As sessões duram 8 horas.

## A barbearia de demonstração (seed)

`npm run seed` cria:

- **3 barbeiros**: Rafael Cortes (50%), Diego Navalha (50%), Bruno Estilo (60%) — seg a sáb, 9h–19h, almoço 12h–13h
- **6 serviços**: Corte (45 min, R$ 50), Barba (30 min, R$ 40), Corte + Barba (75 min, R$ 80, sinal 30%), Pigmentação (30 min, R$ 35), Sobrancelha (15 min, R$ 20), VIP (105 min, R$ 150, sinal 50%)
- **1 plano**: Clube Mensal — 4 cortes, R$ 159,90/mês
- **Chave Pix de demonstração** (`demo@barberflow.com.br`) — troque pela chave real da loja no painel

## O que o sistema faz

### Para o cliente (página pública, mobile-first)
1. Escolhe serviço → barbeiro (ou "qualquer um") → dia → horário livre em tempo real
2. Informa nome e WhatsApp e recebe um **código de confirmação** (ex.: `BF-G5C6`)
3. Se o serviço exige **sinal**, recebe o **Pix copia-e-cola** na hora para garantir o horário
4. Consulta, **remarca e cancela** com código + telefone, sem precisar de conta
5. Sem horário? Entra na **lista de espera** e é chamado no WhatsApp quando abre vaga
6. **Fidelidade**: 1 ponto por atendimento concluído; com 10 pontos, o próximo corte é grátis
7. **Assinantes** do clube agendam usando os créditos do plano, sem pagar o serviço

### Para a barbearia (painel)
- **Agenda do dia** com status, sinal pendente/pago, conclusão com forma de pagamento, falta e cancelamento
- **WhatsApp com 1 clique**: botões geram a conversa de confirmação ou lembrete já escrita (wa.me), sem API paga
- **Serviços e barbeiros**: CRUD completo, comissões, horários por dia da semana, almoço, folgas e bloqueios
- **Clientes**: cadastro automático por telefone, histórico, pontos de fidelidade e contador de faltas
- **Comanda/caixa**: concluir registra o pagamento (Pix, dinheiro, cartão ou assinatura) e calcula a comissão
- **Relatórios**: faturamento do dia e do mês, atendimentos e comissão por barbeiro, taxa de falta e ticket médio
- **Configurações**: nome da loja, cidade e chave Pix

### Regras de negócio implementadas
- Slots a cada 15 minutos, respeitando duração do serviço, expediente, almoço, bloqueios e agendamentos (bloqueio de conflito em tempo real, inclusive na remarcação)
- Pix copia-e-cola no padrão BR Code/EMV oficial, com **CRC16-CCITT real**
- Cancelamento promove automaticamente o primeiro cliente compatível da lista de espera e devolve o crédito de assinatura, se houver
- Comissão calculada sobre o valor do serviço no checkout; atendimento de assinante gera comissão normalmente e não cobra o cliente

## Arquitetura

Zero dependências de runtime: servidor HTTP com `node:http` e banco com `node:sqlite` (ambos nativos do Node 24). Front em HTML/CSS/JS puro, sem framework e sem CDN — tudo servido localmente.

```
src/
  server.ts            Entrada: HTTP, arquivos estáticos, bootstrap
  db.ts                Schema SQLite, configurações, autenticação (scrypt + sessões)
  router.ts            Roteador mínimo e leitura de JSON
  util.ts              Datas, horários (minutos), telefones, códigos
  domain/
    availability.ts    Cálculo de horários livres (expediente/almoço/bloqueios/conflitos)
    booking.ts         Agendar, cancelar, remarcar, sinal, checkout, status, mensagens
    pix.ts             BR Code/EMV com CRC16-CCITT
    loyalty.ts         Clientes, pontos de fidelidade e créditos de assinatura
    waitlist.ts        Lista de espera e promoção automática ao cancelar
    reports.ts         Faturamento, comissões, taxa de falta, ticket médio
  routes/
    public.ts          API pública (agendamento do cliente)
    admin.ts           API do painel (protegida por sessão)
  seed.ts              Barbearia de demonstração
public/
  index.html / app.js  Página de agendamento do cliente
  admin.html / admin.js Painel da barbearia
  style.css            Tema premium: fundo escuro, dourado/âmbar, mobile-first
tests/                 Suíte Vitest (51 testes)
```

Valores monetários são guardados em centavos (inteiros) e horários em minutos desde a meia-noite — sem erro de ponto flutuante nem de fuso nas regras de agenda.

## Endpoints principais

**Públicos**
| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/services`, `/api/barbers`, `/api/plans` | Catálogo ativo |
| GET | `/api/availability?serviceId=&barberId=&date=` | Horários livres (`barberId=any` = qualquer um) |
| POST | `/api/bookings` | Cria agendamento (retorna código e Pix do sinal, se houver) |
| POST | `/api/bookings/lookup` | Consulta por código + telefone |
| POST | `/api/bookings/reschedule` | Remarca por código + telefone |
| POST | `/api/bookings/cancel` | Cancela por código + telefone (promove lista de espera) |
| POST | `/api/waitlist` | Entra na lista de espera |
| GET | `/api/client?phone=` | Pontos, corte grátis, créditos e histórico do cliente |

**Admin** (header `Authorization: Bearer <token>`)
| Método | Rota | Descrição |
|---|---|---|
| POST | `/api/admin/login` | Login (retorna token de 8h) |
| GET/POST/PUT/DELETE | `/api/admin/services`, `/api/admin/barbers`, `/api/admin/plans` | CRUD completo |
| PUT | `/api/admin/barbers/:id/hours` | Horários semanais do barbeiro |
| POST/DELETE | `/api/admin/barbers/:id/blocks`, `/api/admin/blocks/:id` | Folgas e bloqueios |
| GET | `/api/admin/appointments?date=` | Agenda do dia |
| POST | `/api/admin/appointments/:id/status` | Muda status (confirmado/concluído/cancelado/faltou) |
| POST | `/api/admin/appointments/:id/checkout` | Conclui com pagamento e comissão |
| POST | `/api/admin/appointments/:id/deposit-paid` | Confirma o sinal |
| GET | `/api/admin/appointments/:id/whatsapp?kind=confirm\|reminder` | Link wa.me pronto |
| POST | `/api/admin/subscriptions` | Assina um cliente num plano |
| GET | `/api/admin/reports?date=` | Relatórios do dia/mês |
| GET/PUT | `/api/admin/settings` | Nome, cidade e chave Pix da loja |

## Testes

```bash
npm test
```

51 testes cobrindo: disponibilidade e conflitos, almoço e bloqueios, fluxo completo de agendamento, remarcar/cancelar, CRC16 do Pix (vetor conhecido `123456789` → `0x29B1`), fidelidade (ciclo de 10 pontos), lista de espera (promoção ao cancelar), comissões, créditos de assinatura e relatórios.

## Telas (descrição)

- **Página do cliente**: topo escuro com o nome da barbearia em dourado; cartões de serviços com preço e duração; grade de horários em pílulas; confirmação com código grande em dourado, caixa do Pix copia-e-cola com botão de copiar e link para confirmar no WhatsApp.
- **Painel**: abas (Agenda, Serviços, Barbeiros, Clientes, Planos & Assinaturas, Lista de espera, Relatórios, Configurações); agenda em tabela com selos de status coloridos e botões de ação por agendamento; relatórios em cartões de números grandes.

## Limites honestos da v1

- O envio de WhatsApp é por link `wa.me` (o admin clica e envia) — não há envio automático via API oficial nesta versão.
- O sinal no Pix é confirmado manualmente pelo admin ao receber o comprovante (sem conciliação bancária automática).
- Login único de admin (a loja inteira), sem perfis por funcionário.
- O faturamento "do dia" nos relatórios segue a data do pagamento (caixa); os contadores de atendimentos seguem a data do agendamento.
