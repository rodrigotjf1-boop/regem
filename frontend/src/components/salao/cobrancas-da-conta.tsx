'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { LinhaDoQuadro, Valor } from '@/components/lucro/pecas';
import { Carregando, DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { BotaoDaLinha, Dica, Linha, LINHAS } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, FiltroSelect, Filtros, ListaDados, NomeComApoio, semAcento, Situacoes, TituloLista, type Situacao } from '@/components/ui/lista';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { fraseDoMandado } from '@/lib/curso-e-recados';
import {
  aMaisNaTela, comSemana, DA_COBRANCA, emLista, emReais, faixaDasCobrancas, NO_QUADRO_DAS_COBRANCAS, plural, SITUACOES_DA_COBRANCA, type AbaDasCobrancas, type CobrancaNaTela,
  type LojaNasCobrancas,
} from '@/lib/regras-do-salao';
import { DizerOQueE } from './dizer-o-que-e';
import { GavetaDaCobranca } from './gaveta-da-cobranca';
import { SemLinha } from './lista-das-placas';
import { MandarOQueORegemEscreve } from './mandar-o-recado';
import { AFaixa, ID_DAS_COBRANCAS, mudouNoMeio, SeloDaCobranca } from './pecas';

// SALÃO › COBRANÇAS DA CONTA: o que saiu na conta do cliente sem a regra deixar, nos últimos 30 dias. A tela mostra e explica. Quem decide é a
// loja, e nada aqui mexe na conta de ninguém. O gerente vê os casos da loja dele, sem os valores.

export function CobrancasDaConta({ lojaInicial, vez, treino, hojeDe }: { lojaInicial: string; vez: number; treino: boolean; hojeDe: (lojaId: string) => string }) {
  const { l, carregar, aceitar } = useTela(apiSalao.cobrancas, vez, 'Não consegui ler as contas agora. Nada mudou nelas.', DE_NOVO_MS * 5);
  if (l.tipo === 'lendo') return <Carregando texto="Lendo as contas" />;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  return (
    <>
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A lista é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <AsCobrancas aba={l.v} lojaInicial={lojaInicial} treino={treino} hojeDe={hojeDe} aoReler={carregar} aoGravar={aceitar} />
    </>
  );
}

function AsCobrancas({
  aba,
  lojaInicial,
  treino,
  hojeDe,
  aoReler,
  aoGravar,
}: {
  aba: AbaDasCobrancas;
  lojaInicial: string;
  treino: boolean;
  hojeDe: (lojaId: string) => string;
  aoReler: () => void;
  aoGravar: (aba: AbaDasCobrancas) => void;
}) {
  const [abertaId, setAbertaId] = useState<string | null>(null);
  const [dizendo, setDizendo] = useState(false);
  const aberta = aba.cobrancas.find((c) => c.lojaId + c.id === abertaId);
  const abrir = (c: CobrancaNaTela) => setAbertaId(c.lojaId + c.id);
  const faixa = faixaDasCobrancas(aba);
  const pedem = aba.cobrancas.filter((c) => c.situacao === 'conferir').slice(0, NO_QUADRO_DAS_COBRANCAS);
  const contaram = aba.lojas.filter((l) => l.contou);
  const comDuvida = aba.podeGravar ? contaram.filter((l) => l.parecem.length > 0) : [];
  const duvidas = comDuvida.reduce((s, l) => s + l.parecem.length, 0);
  const umaLoja = aba.lojas.length < 2;

  return (
    <>
      {faixa && <AFaixa faixa={faixa} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <Bloco titulo="O que pede você">
          {pedem.length === 0 && duvidas === 0 ? (
            <p className="text-sm">Nenhuma cobrança pede você agora.</p>
          ) : (
            <ol className="divide-y divide-border">
              {duvidas > 0 && (
                <LinhaDoQuadro
                  n={1}
                  titulo="Diga o que é cada item"
                  texto={`${plural(duvidas, 'item do cardápio parece', 'itens do cardápio parecem')} couvert, consumação ou multa${umaLoja ? '' : `, na ${emLista(comDuvida.map((l) => l.nome))}`}.`}
                >
                  <BotaoDaLinha rotulo="Dizer" de="o que é cada item" tom="default" aoClicar={() => setDizendo(true)} />
                </LinhaDoQuadro>
              )}
              {pedem.map((c, i) => (
                <LinhaDoQuadro key={c.lojaId + c.id} n={(duvidas ? 1 : 0) + i + 1} titulo={c.nome} texto={`${umaLoja ? '' : `${c.loja}. `}${c.quantas}`}>
                  <BotaoDaLinha rotulo="Ver" de={`${c.nome}, ${c.loja}`} tom={duvidas || i ? 'outline' : 'default'} aoClicar={() => abrir(c)} />
                </LinhaDoQuadro>
              ))}
            </ol>
          )}
        </Bloco>
        <div className="min-w-0 space-y-4">
          <MandarAQuemResolve aba={aba} hojeDe={hojeDe} aoReler={aoReler} />
          <NaComanda aoDizer={aba.podeGravar && contaram.length > 0 ? () => setDizendo(true) : null} />
        </div>
      </div>
      <ListaDasCobrancas aba={aba} lojaInicial={lojaInicial} hojeDe={hojeDe} aoAbrir={abrir} />
      {aberta && (
        <GavetaDaCobranca
          key={aberta.lojaId + aberta.id}
          c={aberta}
          hoje={hojeDe(aberta.lojaId)}
          presidente={aba.presidente}
          podeGravar={aba.podeGravar}
          equipe={aba.lojas.find((l) => l.id === aberta.lojaId)?.equipe ?? []}
          treino={treino}
          voltarPara={ID_DAS_COBRANCAS}
          aoFechar={() => setAbertaId(null)}
          aoGravar={aoGravar}
          aoReler={aoReler}
        />
      )}
      {dizendo && (
        <DizerOQueE
          lojas={contaram}
          voltarPara={ID_DAS_COBRANCAS}
          aoFechar={() => setDizendo(false)}
          aoReler={aoReler}
          aoGravar={(nova) => {
            setDizendo(false);
            aoGravar(nova);
          }}
        />
      )}
    </>
  );
}

/** As cobranças para conferir, a um colega da loja. O texto vai sem os valores, e só sai depois de a pessoa ler e digitar. */
function MandarAQuemResolve({ aba, hojeDe, aoReler }: { aba: AbaDasCobrancas; hojeDe: (lojaId: string) => string; aoReler: () => void }) {
  const [loja, setLoja] = useState<LojaNasCobrancas | null>(null);
  const comCasos = aba.lojas.filter((l) => l.resumo.casos > 0 && l.equipe.length > 0);
  const variasLojas = aba.lojas.length > 1;
  if (!aba.podeGravar || !comCasos.length) return null;
  return (
    <Bloco titulo="Mandar a quem resolve">
      <ul className={LINHAS}>
        {comCasos.map((l) => (
          <Linha key={l.id} titulo={variasLojas ? l.nome : 'A lista do que conferir'} detalhe={l.mandadas ? fraseDoMandado(l.mandadas, hojeDe(l.id)) : `${plural(l.resumo.casos, 'caso', 'casos')}, sem os valores.`}>
            <BotaoDaLinha rotulo={l.mandadas ? 'Mandar de novo' : 'Mandar'} de={`a lista das cobranças, ${l.nome}`} aoClicar={() => setLoja(l)} />
          </Linha>
        ))}
      </ul>
      {loja && (
        <MandarOQueORegemEscreve
          titulo={variasLojas ? `Mandar a lista, ${loja.nome}` : 'Mandar a lista'}
          tipo="cobrancas"
          lojaId={loja.id}
          noiteId={null}
          equipe={loja.equipe.map((p) => ({ id: p.id, nome: p.nome, apoio: p.funcao }))}
          voltarPara={ID_DAS_COBRANCAS}
          aoFechar={() => setLoja(null)}
          aoMandar={() => {
            setLoja(null);
            aoReler();
          }}
          aoErro={(e) => mudouNoMeio(e, { aoFechar: () => setLoja(null), reler: aoReler })}
        />
      )}
    </Bloco>
  );
}

/** Como o aviso aparece para quem lança. É só o desenho: os botões de verdade estão na comanda. */
function NaComanda({ aoDizer }: { aoDizer: (() => void) | null }) {
  return (
    <Bloco titulo="Na hora, na comanda">
      <p className="break-words text-sm">Com o aviso ligado em Ajustes, quem lança o couvert num dia sem show vê isto:</p>
      <div className="space-y-2 rounded-lg border border-border bg-secondary p-3 text-sm">
        <b className="block break-words">Hoje não tem show marcado</b>
        <span className="block break-words">O couvert só vale com música ao vivo.</span>
        <span className="flex flex-wrap gap-2 text-xs font-semibold">
          <span className="rounded-md border border-input bg-card px-2 py-1">Não lançar</span>
          <span className="rounded-md border border-input bg-card px-2 py-1">Tem show hoje</span>
        </span>
      </div>
      <Dica>O aviso não trava a venda. Ele aparece também para a multa de comanda, a consumação mínima e os 10% no balcão.</Dica>
      {aoDizer && (
        <Button type="button" size="sm" variant="outline" className="h-auto min-h-10 whitespace-normal" onClick={aoDizer}>
          O que é cada item do cardápio
        </Button>
      )}
    </Bloco>
  );
}

const TOM = { conferir: 'aviso', perguntar: undefined, resolvida: undefined, naoera: undefined } as const;

function ListaDasCobrancas({ aba, lojaInicial, hojeDe, aoAbrir }: { aba: AbaDasCobrancas; lojaInicial: string; hojeDe: (lojaId: string) => string; aoAbrir: (c: CobrancaNaTela) => void }) {
  const [busca, setBusca] = useState('');
  const [loja, setLoja] = useState(aba.lojas.length > 1 && aba.lojas.some((l) => l.id === lojaInicial) ? lojaInicial : '');
  const [sit, setSit] = useState(-1);
  const situacoes: Situacao<CobrancaNaTela>[] = SITUACOES_DA_COBRANCA.map((s) => ({ rotulo: DA_COBRANCA[s].aba, filtro: (c) => c.situacao === s, tom: TOM[s] }));
  const procura = semAcento(busca.trim());
  const base = aba.cobrancas.filter((c) => (!loja || c.lojaId === loja) && (!procura || semAcento(`${c.nome} ${c.oque}`).includes(procura)));
  const linhas = sit < 0 ? base : base.filter(situacoes[sit].filtro);
  if (!aba.cobrancas.length)
    return (
      <Card className="space-y-1 p-8 text-center text-sm">
        <h2 id={ID_DAS_COBRANCAS} tabIndex={-1} className="font-display text-lg font-bold outline-none">
          Nada para conferir
        </h2>
        <p>Olhei as contas dos últimos 30 dias, e nenhuma cobrança fugiu da regra.</p>
      </Card>
    );
  return (
    <section aria-labelledby={ID_DAS_COBRANCAS} className="space-y-3">
      <TituloLista id={ID_DAS_COBRANCAS} titulo="As cobranças" total={aba.cobrancas.length} mostrando={linhas.length} um="cobrança" varios="cobranças" />
      <Situacoes base={base} opcoes={situacoes} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todas', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="salao-cobrancas-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome" />
        {aba.lojas.length > 1 && (
          <FiltroSelect id="salao-cobrancas-loja" rotulo="Loja" todos="Todas as lojas" opcoes={aba.lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja} aoMudar={setLoja} />
        )}
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha
          titulo="Nenhuma cobrança com esse filtro"
          aoLimpar={() => {
            setBusca('');
            setLoja('');
            setSit(-1);
          }}
        />
      ) : (
        <ListaDados
          legenda="As cobranças que pedem conferência"
          linhas={linhas}
          chave={(c) => c.lojaId + c.id}
          nome={(c) => `${c.nome}, ${c.loja}`}
          colunas={[
            { titulo: 'A cobrança', classe: 'min-w-56', celula: (c) => <NomeComApoio nome={c.nome} apoio={c.loja} /> },
            { titulo: 'Quando', classe: 'min-w-32', celula: (c) => comSemana(c.dia, hojeDe(c.lojaId)) },
            { titulo: 'Quantas', classe: 'min-w-32', celula: (c) => c.quantas },
            {
              titulo: 'A mais',
              classe: 'min-w-36',
              celula: (c) => (aba.presidente && c.aMais ? <Valor>{emReais(c.aMais)}</Valor> : <span className="break-words">{aMaisNaTela(c, aba.presidente)}</span>),
            },
            { titulo: 'Situação', classe: 'min-w-40', celula: (c) => <SeloDaCobranca situacao={c.situacao} /> },
          ]}
          acoes={() => [{ rotulo: 'Abrir', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </section>
  );
}
