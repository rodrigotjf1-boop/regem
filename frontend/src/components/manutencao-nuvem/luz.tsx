'use client';

import { useState } from 'react';
import { ZapOff } from 'lucide-react';
import { Quadro } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Carregando, Cartao, DE_NOVO_MS, nomeDaLinha } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Selo, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { getCategoria } from '@/lib/api';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { TOM_NA_TELA } from '@/lib/manutencao';
import type { CasoNaLista, PerguntaDaQueda } from '@/lib/manutencao-nuvem';
import { Campo, useDaNuvem, useEnvio, type AoAbrir } from './pecas';

// TAREFAS › MANUTENÇÃO › QUEIMOU COM A LUZ (protótipo `mockups/regem-manutencao-preventiva.html`, a aba da luz; MT-8): a pergunta da queda e os casos,
// cada um com a próxima data da distribuidora. O Regem conta os dias e deixa os textos prontos; quem fala com ela é uma pessoa.

const TITULO = 'luz-titulo';
interface Acoes {
  aoAbrir: AoAbrir;
  aoMudar: () => void;
  aoVerAparelhos: () => void;
}

export function Luz({ vez, ...acoes }: { vez: number } & Acoes) {
  const { l, carregar } = useDaNuvem(api.luz, vez, 'Não consegui carregar os casos agora. Nada foi mudado.', DE_NOVO_MS);
  const d = l.tipo === 'ok' && Array.isArray(l.v?.casos) ? l.v : null;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h2 id={TITULO} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Queimou com a luz
        </h2>
        <p className={`max-w-3xl break-words text-sm ${texto2}`}>
          Se a rede elétrica queimou o aparelho, dá para pedir à distribuidora que conserte, troque ou pague. Ela tem prazo para vir olhar e para responder. Eu conto os dias, junto as provas e deixo os textos prontos. Quem pede é você.
        </p>
      </div>
      {l.tipo === 'lendo' && <Carregando texto="Carregando os casos da luz…" />}
      {l.tipo === 'erro' && (
        <Card className="p-4">
          <Falhou msg={l.msg} tentar={carregar} />
        </Card>
      )}
      {l.tipo === 'ok' && l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      {d && (
        <>
          {d.perguntas.map((q) => (
            <Pergunta key={q.id} q={q} {...acoes} />
          ))}
          {d.casos.length > 0 && <Casos titulo="Casos abertos" casos={d.casos} aoAbrir={acoes.aoAbrir} />}
          {!d.perguntas.length && !d.casos.length && (
            <EmptyState
              icon={<ZapOff className="h-6 w-6" aria-hidden="true" />}
              title="Nenhum caso aberto"
              description={d.vazio.replace(/^Nenhum caso\. /, '')}
              action={
                <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={acoes.aoVerAparelhos}>
                  Ver os aparelhos
                </Button>
              }
            />
          )}
          {d.encerrados.length > 0 && <Casos titulo="Encerrados" casos={d.encerrados} aoAbrir={acoes.aoAbrir} />}
          {!d.pergunta && getCategoria() === 'presidente' && (
            <p className={`break-words text-sm ${texto2}`}>Quando a luz cair e voltar, eu posso perguntar se algum aparelho não ligou de novo. Está desligado: ligue em Configurações › Manutenção.</p>
          )}
        </>
      )}
    </div>
  );
}

function Casos({ titulo, casos, aoAbrir }: { titulo: string; casos: readonly CasoNaLista[]; aoAbrir: AoAbrir }) {
  return (
    <Cartao titulo={titulo}>
      <ul className="divide-y divide-border">
        {casos.map((c) => (
          <li key={c.id} data-caso={c.momento} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-72">
              <b className="block break-words">{c.titulo}</b>
              <span className="block break-words">{c.linha}</span>
              <span className={`block break-words text-xs ${texto2}`}>{[c.loja, c.queda].filter(Boolean).join(' · ')}</span>
            </span>
            <Selo tom={TOM_NA_TELA[c.tom]}>{c.selo}</Selo>
            <Button type="button" size="sm" variant="outline" aria-label={`Abrir o caso: ${nomeDaLinha(c.titulo, c.loja, c.queda)}`} onClick={() => aoAbrir({ que: 'caso', id: c.id, nome: c.titulo })}>
              Abrir
            </Button>
          </li>
        ))}
      </ul>
    </Cartao>
  );
}

/** Uma pergunta por queda. "Nada parou" e "Não foi luz" guardam na hora; "Um não ligou" escolhe o aparelho e abre o caso com a hora já posta. */
function Pergunta({ q, aoAbrir, aoMudar }: { q: PerguntaDaQueda } & Acoes) {
  const [escolhendo, setEscolhendo] = useState(false);
  // A pergunta respondida sai da tela: o foco volta ao título.
  const { enviando, erro, mandar } = useEnvio({
    aoMudar,
    aoFechar: () => document.getElementById(TITULO)?.focus(),
  });
  const responder = (resposta: 'nada_parou' | 'nao_foi_luz') => void mandar(() => api.responderDaQueda(q.id, { versao: q.versao, resposta }));
  const onde = nomeDaLinha(q.loja, q.texto);
  return (
    <Card role="region" aria-label={`${q.titulo} ${onde}`} data-queda className="min-w-0 space-y-3 p-4">
      <Faixa tom="aviso" titulo={q.titulo}>
        {[q.loja, q.texto].filter(Boolean).join('. ')}
      </Faixa>
      <p className={`break-words text-sm ${texto2}`}>{q.dica}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => setEscolhendo(true)}>
          Um não ligou
        </Button>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => responder('nada_parou')}>
          Nada parou
        </Button>
        <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={enviando} onClick={() => responder('nao_foi_luz')}>
          Não foi luz
        </Button>
      </div>
      {erro && (
        <Faixa tom="critico" aoVivo>
          {erro}
        </Faixa>
      )}
      {escolhendo && <QualAparelho q={q} aoAbrir={aoAbrir} aoFechar={() => setEscolhendo(false)} />}
    </Card>
  );
}

function QualAparelho({ q, aoAbrir, aoFechar }: { q: PerguntaDaQueda; aoAbrir: AoAbrir; aoFechar: () => void }) {
  const [id, setId] = useState(q.aparelhos.length === 1 ? q.aparelhos[0].id : '');
  const nenhum = !q.aparelhos.length;
  const seguir = () => {
    aoFechar();
    if (nenhum) return aoAbrir({ que: 'aparelho-novo' });
    aoAbrir({ que: 'caso-novo', id, nome: q.aparelhos.find((a) => a.id === id)?.nome ?? 'Aparelho', quedaId: q.id });
  };
  return (
    <Quadro titulo="Qual aparelho não ligou de novo?" botao={nenhum ? 'Cadastrar pela foto' : 'Seguir'} pronto={nenhum || !!id} enviando={false} erro="" aoFechar={aoFechar} aoEnviar={seguir}>
      {nenhum ? (
        <p className="break-words">{q.loja ?? 'Esta loja'} ainda não tem aparelho cadastrado. Cadastre pela foto da etiqueta, e abra o caso pela ficha dele.</p>
      ) : (
        <>
          <Campo id="luz-qual-aparelho" rotulo="O aparelho">
            <Select id="luz-qual-aparelho" data-foco-inicial value={id} onChange={(e) => setId(e.target.value)}>
              {!id && <option value="">Escolha o aparelho</option>}
              {q.aparelhos.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nome}
                </option>
              ))}
            </Select>
          </Campo>
          <p className={`break-words ${texto2}`}>Se foi mais de um, abra um caso para cada: os outros, pela ficha deles em Aparelhos.</p>
        </>
      )}
    </Quadro>
  );
}
