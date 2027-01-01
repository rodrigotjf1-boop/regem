'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { SITUACOES_DA_LISTA, type LinhaDaLista, type QuePede, type SituacaoDaAutorizacao, type TelaDasAutorizacoes } from '@/lib/autorizacoes';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Bloco } from '@/components/conciliacao/quadro';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, semAcento, SituacoesContadas, texto2, TituloLista, Vazio, type Coluna } from '@/components/ui/lista';
import type { Decidir } from './dialogos';
import { OsUsos } from './gavetas';
import { Barra, Dica, ID_DO_TITULO, LinhaPronta, Linhas, SeloDito } from './pecas';

// "AS AUTORIZAÇÕES" (protótipo `mockups/regem-mister-autorizacoes.html`): o que pede você, o que ele fez hoje, "Precisou parar?" e a lista. Tudo
// chega pronto do servidor; o gerente recebe só o que é da loja dele.

export type Tocar = { aoAbrir: (id: string, nome: string) => void; aoVerOferta: (item: QuePede) => void; aoDecidir: (d: Decidir) => void; aoDarUma: () => void; aoCriarPin: () => void };

export function AsAutorizacoes({ t, ...tocar }: Tocar & { t: TelaDasAutorizacoes }) {
  const presidente = t.nivel === 'presidente';
  const nada = t.lista.length === 0;
  // Quem já tinha o boleto por foto entrando sozinho não ouve que ele pergunta toda vez.
  const jaAnota = t.pede.some((p) => p.qual === 'oferta' && !p.loja);
  return (
    <div className="space-y-5">
      {t.semPin ? (
        <Chamada titulo="Falta o seu PIN de aprovação" texto="É ele que assina a autorização. Sem o PIN, o Mister continua perguntando toda vez.">
          <Button type="button" className={BOTAO_DO_PE} onClick={tocar.aoCriarPin}>
            Criar o PIN
          </Button>
        </Chamada>
      ) : (
        nada &&
        (presidente ? (
          <Chamada titulo="Você ainda não autorizou nada" texto={`${jaAnota ? '' : 'Hoje o Mister pergunta toda vez. '}Quando você aprovar a mesma coisa várias vezes, ele oferece.`}>
            <Button type="button" className={BOTAO_DO_PE} onClick={tocar.aoDarUma}>
              Dar uma autorização
            </Button>
          </Chamada>
        ) : (
          <Chamada titulo={`Nenhuma autorização ${t.lojas.length === 1 ? 'na sua loja' : 'nas suas lojas'}`} texto={`Quem autoriza é o presidente.${t.pedir.length ? ' Você pode pedir uma.' : ''}`} />
        ))
      )}
      {(!nada || t.pede.length > 0 || !presidente) && (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 lg:grid-rows-[auto_1fr]">
          <OQuePede t={t} {...tocar} />
          {!nada && (
            <Bloco titulo="O que ele fez hoje" className="lg:row-span-2">
              {t.fez.linhas.length ? <OsUsos usos={t.fez.linhas} aoDizer={(u) => tocar.aoDecidir({ o: 'naoEra', u })} /> : <p className="text-sm">Nada ainda hoje.</p>}
              {t.fez.resumo && <Dica>{t.fez.resumo}</Dica>}
            </Bloco>
          )}
          {t.parar && (
            <Bloco titulo="Precisou parar?">
              <p className="text-sm">Vale na hora, sem o PIN. Para voltar, só com o PIN{presidente ? '' : ' do presidente'}.</p>
              <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => tocar.aoDecidir({ o: 'pararTodas', ...t.parar! })}>
                {t.parar.botao}
              </Button>
            </Bloco>
          )}
        </div>
      )}
      <ALista linhas={t.lista} umaLoja={t.lojas.length < 2} aoAbrir={tocar.aoAbrir} />
    </div>
  );
}

function Chamada({ titulo, texto, children }: { titulo: string; texto: string; children?: React.ReactNode }) {
  return (
    <Card className="space-y-3 p-6 text-center">
      <div>
        <p className="font-display text-lg font-semibold">{titulo}</p>
        <p className={`mx-auto max-w-xl text-sm ${texto2}`}>{texto}</p>
      </div>
      {children}
    </Card>
  );
}

function OQuePede({ t, aoAbrir, aoVerOferta, aoDecidir }: Tocar & { t: TelaDasAutorizacoes }) {
  const fazer = (p: QuePede) => {
    const daLista = t.lista.find((x) => x.id === p.autorizacaoId);
    switch (p.acao!.faz) {
      case 'oferta':
      case 'pedido':
        return aoVerOferta(p);
      case 'desta':
        return aoDecidir({ o: 'desta', id: p.autorizacaoId!, texto: `${p.texto}, ele não pede o plano.` });
      case 'renovar':
        // Sem a linha dela na lista, a gaveta lê como ela está agora.
        return daLista ? aoDecidir({ o: 'assinar', q: { escolha: { acao: 'renovar', autorizacaoId: daLista.id, versao: daLista.versao }, acabaA: daLista.ate.dia } }) : aoAbrir(p.autorizacaoId!, p.nome);
      default:
        return aoAbrir(p.autorizacaoId!, p.nome);
    }
  };
  return (
    <Bloco titulo="O que pede você">
      {t.pede.length ? (
        <Linhas>
          {t.pede.map((p) => (
            <LinhaPronta key={p.chave} titulo={p.nome} texto={p.texto}>
              {p.selo && <SeloDito {...p.selo} />}
              {p.acao && (
                <Button type="button" size="sm" variant={p.acao.faz === 'renovar' ? undefined : 'outline'} className={BOTAO_DO_PE} aria-label={`${p.acao.texto}: ${p.nome}`} onClick={() => fazer(p)}>
                  {p.acao.texto}
                </Button>
              )}
            </LinhaPronta>
          ))}
        </Linhas>
      ) : (
        <p className="text-sm">Nada agora.</p>
      )}
      {t.nivel === 'gerente' && t.pedir.length > 0 && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => aoDecidir({ o: 'pedir', opcoes: t.pedir })}>
          Pedir uma autorização
        </Button>
      )}
    </Bloco>
  );
}

function ALista({ linhas: todas, umaLoja, aoAbrir }: { linhas: LinhaDaLista[]; umaLoja: boolean; aoAbrir: Tocar['aoAbrir'] }) {
  const [sit, setSit] = useState<SituacaoDaAutorizacao | null>(null);
  const [busca, setBusca] = useState('');
  const procura = semAcento(busca.trim());
  const base = todas.filter((a) => !procura || semAcento(`${a.nome} ${a.onde}`).includes(procura));
  // A situação que ninguém tem some, menos a que está ligada: senão a lista ficaria presa num filtro que não se vê.
  const opcoes = SITUACOES_DA_LISTA.filter((s) => s.situacao === sit || todas.some((a) => a.situacao === s.situacao)).map((s) => ({ ...s, n: base.filter((a) => a.situacao === s.situacao).length }));
  const linhas = sit ? base.filter((a) => a.situacao === sit) : base;
  const colunas: Coluna<LinhaDaLista>[] = [
    { titulo: 'Autorização', classe: 'min-w-44', celula: (a) => <NomeComApoio nome={a.nome} apoio={umaLoja ? undefined : a.onde} /> },
    {
      titulo: 'Limite', classe: 'min-w-32',
      celula: (a) => (
        <span className="inline-block min-w-0 break-words">
          {a.limite}
          {a.cada && <span className={`block text-xs ${texto2}`}>{a.cada}</span>}
        </span>
      ),
    },
    {
      titulo: 'Usou', classe: 'min-w-32',
      celula: (a) => (
        <span className="inline-block min-w-0 break-words">
          {a.usou}
          {a.gasto !== null && <Barra gasto={a.gasto} teto={a.teto} />}
        </span>
      ),
    },
    {
      titulo: 'Até quando', classe: 'min-w-36',
      celula: (a) => (
        <span className="inline-block min-w-0 break-words">
          {a.ate.titulo}
          <span className={`block text-xs ${texto2}`}>{a.ate.dia}</span>
        </span>
      ),
    },
    { titulo: 'Situação', celula: (a) => <SeloDito tom={a.tom} dito={a.situacaoDita} /> },
  ];
  return (
    <section aria-labelledby={ID_DO_TITULO} className="space-y-3">
      <TituloLista id={ID_DO_TITULO} titulo="As autorizações" total={todas.length} mostrando={linhas.length} um="autorização" varios="autorizações" />
      {todas.length === 0 ? (
        <Vazio>Nenhuma autorização ainda.</Vazio>
      ) : (
        <>
          <SituacoesContadas todas={{ rotulo: 'Todas', n: base.length }} opcoes={opcoes} valor={opcoes.findIndex((o) => o.situacao === sit)} aoMudar={(i) => setSit(i < 0 ? null : opcoes[i].situacao)} />
          <Filtros>
            <FiltroBusca id="autorizacoes-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
          </Filtros>
          {linhas.length === 0 ? (
            <Vazio
              aoLimpar={() => {
                setSit(null);
                setBusca('');
              }}
            />
          ) : (
            <ListaDados
              legenda="As autorizações dadas ao Mister, com o limite, a data e a situação"
              linhas={linhas}
              chave={(a) => a.id}
              nome={(a) => (umaLoja ? a.nome : `${a.nome}, ${a.onde}`)}
              colunas={colunas}
              acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: (a) => aoAbrir(a.id, a.nome) }]}
            />
          )}
        </>
      )}
    </section>
  );
}
