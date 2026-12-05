# Ponto +Maker — ponto eletrônico da equipe

Sistema de ponto eletrônico da **+Maker** em **Vite + React (PWA)** (front) e **Express + PostgreSQL** (API).

## Como rodar

Crie `server/.env` com:
```
DATABASE_URL=postgresql://usuario:senha@host:porta/banco
```

```bash
npm run install:all      # instala server e client
npm run seed             # (opcional) recria as tabelas e popula com dados de exemplo
npm run dev:server       # API em http://localhost:3000
npm run dev:client       # front em http://localhost:5173 (proxy /api → 3000)
```

Produção (um só servidor): `npm run build && npm start` → http://localhost:3000.

## Contas de demonstração (senha `123456`)

| Perfil | E-mail |
|---|---|
| Dono do sistema | dono@maismaker.com.br |
| Administrador | admin@maismaker.com.br |
| Gestão – Unidade Graças | gestao@maismaker.com.br |
| Secretaria – Unidade Graças | secretaria@maismaker.com.br |
| Gestão – Unidade Casa Amarela | gestao.casaamarela@maismaker.com.br |
| Professor | ricardo.neto@maismaker.com.br |
| Funcionário (porteiro) | porteiro@maismaker.com.br |

## Funcionalidades

| Perfil | O que faz |
|---|---|
| Funcionário(a) (porteiro, merendeira, serviços gerais…) | Só bate o próprio ponto e vê o próprio espelho |
| Professor(a) | Bate o ponto e vê o próprio espelho |
| Secretaria | Bate o ponto; acompanha a equipe da unidade (painel, registros com foto e mapa, espelhos) |
| Gestão | Tudo da secretaria + define os horários de cada um, lança ajustes e define as regras do ponto da unidade |
| Dono / administrador | Cadastra unidades e acompanha o ponto de qualquer unidade |

- **Batida com foto** (câmera frontal; sem câmera, abre a câmera do celular ou um arquivo) e **localização**. Se a unidade tiver o local cadastrado, mostra a distância e pode **bloquear batidas fora do raio**.
- **Sequência validada**: fora → início do expediente ou hora extra; trabalhando → almoço, pausa ou fim; almoço → retorno; pausa → fim da pausa. Um registro fora de ordem é recusado.
- **Horários de trabalho** (aba *Horários*): a gestão define, para cada pessoa e cada dia da semana, entrada, saída e almoço/intervalo. Há atalhos para copiar a segunda para os outros dias úteis.
- **Várias unidades**: quem trabalha em mais de uma unidade tem horário em cada uma; horários sobrepostos são recusados, e ao bater o ponto a pessoa escolhe a unidade (o sistema sugere a do horário mais próximo).
- **Atrasos e faltas**: com base no horário e na tolerância da unidade (padrão 5 min), o painel mostra quem está no horário, atrasado, chegou atrasado ou não veio; o espelho marca atraso e saída antecipada em cada dia.
- **Espelho de ponto** por período: trabalhado = (expediente − almoço) + hora extra; previsto = soma dos horários do dia (sem horário definido, vale a jornada diária do cadastro, de seg a sex); dias com previsto e sem registro aparecem como **Falta**. Para a gestão de uma unidade, o espelho mostra só o que foi trabalhado nela; o próprio funcionário vê todas as unidades juntas. Exporta **CSV** (Excel) e **imprime/salva em PDF** com campos de assinatura.
- **Ajustes** (esqueceu de bater): a gestão lança com justificativa; ficam identificados no espelho e só ajustes podem ser apagados.
- As fotos ficam no banco de dados (o disco do Railway é apagado a cada deploy).

## Celular, tablet e PWA

O sistema é instalável (botão **Instalar app** no Android/desktop e instruções para iPhone), funciona em tela cheia e respeita o notch. No celular e no tablet, **toda tabela mantém o formato e rola para os lados dentro do próprio cartão** (a página nunca rola de lado), com a primeira coluna — funcionário, data — fixa à esquerda.

## Estrutura

```
server/  db.js (schema), seed.js (dados de exemplo), server.js (login, unidades, usuários), ponto.js (ponto eletrônico)
client/  src/pages: Login, Ponto, Cadastros (Unidades e Equipe)
```
