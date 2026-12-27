'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { GavetaDoServico } from '@/components/manutencao/gaveta-do-servico';
import { DE_NOVO_MS, nomeDaLinha, useTela } from '@/components/manutencao/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { apiManutencao } from '@/lib/api-manutencao';
import { TOM_NA_TELA, type Nomeado } from '@/lib/manutencao';

// A MANUTENÇÃO EM TAREFAS (protótipo `mockups/regem-manutencao-preventiva.html`, o ajuste "Lembrar da manutenção de cada aparelho"): o que passou
// da data e o que chegou a hora, para quem está no turno anotar dali mesmo. Com o lembrete da loja desligado, nada aparece, e Tarefas fica
// como sempre foi.

const TITULO = 'manutencao-do-turno';

export function ManutencaoDoTurno() {
  const [vez, setVez] = useState(0);
  const [aberto, setAberto] = useState<Nomeado | null>(null);
  // Depois de anotar a última, o cartão fica e diz que acabou: sumir debaixo de quem acabou de tocar deixaria a pessoa sem resposta.
  const [abriu, setAbriu] = useState(false);
  const { l, carregar } = useTela(apiManutencao.turno, vez, 'Não consegui ler as manutenções agora.', DE_NOVO_MS);
  // Tarefas é a tela de todo mundo: uma resposta fora do formato não pode derrubar a página. Sem a lista, este cartão não aparece.
  const itens = (l.tipo === 'ok' && l.v?.itens) || [];
  if (!abriu && (l.tipo === 'lendo' || (l.tipo === 'ok' && !l.velha && !itens.length))) return null;
  return (
    <Card role="region" aria-labelledby={TITULO} className="mb-5 space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={TITULO} tabIndex={-1} className="font-display text-base font-bold outline-none">
          Manutenção
        </h2>
        <Link href="/manutencao?parte=agenda" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          Ver a agenda
        </Link>
      </div>
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && l.velha && <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />}
      {l.tipo === 'ok' && !itens.length && !l.velha && <p className="text-sm">Nenhuma manutenção pede alguém agora.</p>}
      {itens.length > 0 && (
        <ul className="divide-y divide-border">
          {itens.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-0 flex-1 basis-56">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <b className="min-w-0 break-words">{s.nome}</b>
                  <Selo tom={TOM_NA_TELA[s.tom]}>{s.nomeDaSituacao}</Selo>
                </span>
                <span className={`block break-words ${texto2}`}>{[s.que, s.loja, s.proxima, s.detalhe].filter(Boolean).join(' · ')}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Abrir: ${nomeDaLinha(s.nome, s.que, s.loja)}`}
                onClick={() => {
                  setAbriu(true);
                  setAberto({ id: s.id, nome: s.nome });
                }}
              >
                Abrir
              </Button>
            </li>
          ))}
        </ul>
      )}
      {aberto && <GavetaDoServico key={aberto.id} id={aberto.id} nome={aberto.nome} vez={vez} voltarPara={TITULO} aoMudar={() => setVez((n) => n + 1)} aoFechar={() => setAberto(null)} />}
    </Card>
  );
}
