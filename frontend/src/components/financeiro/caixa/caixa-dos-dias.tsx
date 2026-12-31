'use client';

import { useId, useState } from 'react';
import Link from 'next/link';
import { Eye } from 'lucide-react';
import { apiCaixa } from '@/lib/api-caixa-90-dias';
import {
  prazosDaTela,
  semanasAte,
  SITUACAO_DA_SEMANA,
  textoDaSemana,
  tituloDoQueFalta,
  type ApoioDoCaixa,
  type Caixa90Dias,
  type ChaveDaSaida,
  type ContaDoCaixa,
  type ProvaDoCaixa,
  type SemanaDoCaixa,
  type SituacaoDaSemana,
} from '@/lib/caixa-90-dias';
import { Button, buttonVariants } from '@/components/ui/button';
import { FiltroBusca, Filtros, FiltroSelect, ListaDados, NomeComApoio, semAcento, Selo, Situacoes, texto2, TituloLista, Vazio, type Situacao } from '@/components/ui/lista';
import { Falhou, useLeitura } from '../contas/leitura';
import { Faixa, Par, Pares } from '../contas/pecas';
import type { DialogoDoCaixa } from './dialogos';
import { Dica, FaixaDoServidor, Linha, Linhas, Quadrinho, Reais } from './pecas';

// O CAIXA DOS PRÓXIMOS DIAS (protótipo `mockups/regem-caixa-e-contratos.html`, CX-1 a CX-6 e CX-9): o dia em que falta dinheiro, o motivo, o que
// resolve, da saída mais barata à mais cara, e a semana a semana. As retiradas dos sócios e a reserva leem à parte: a falha delas não tira o caixa.

export type AbertoNaTela = { gaveta: 'semana'; id: string } | { gaveta: 'saida'; chave: ChaveDaSaida } | null;

interface Props {
  c: Caixa90Dias;
  /** O "E se…" que a pessoa escolheu, mesmo antes de a conta chegar. */
  se: ChaveDaSaida | '';
  lendo: boolean;
  aoEscolher: (se: ChaveDaSaida | '') => void;
  abrir: (d: DialogoDoCaixa) => void;
  aoVer: (a: AbertoNaTela) => void;
  /** Muda quando algo foi gravado: as retiradas e a reserva leem de novo. */
  vez: number;
}

export function CaixaDosDias(p: Props) {
  const { c, abrir } = p;
  return (
    <div className="space-y-4">
      {c.conta ? <AConta {...p} conta={c.conta} /> : <OQueFalta c={c} abrir={abrir} />}
      {c.combinadas.length > 0 && <Combinadas c={c} abrir={abrir} />}
      <Apoio vez={p.vez} abrir={abrir} />
      <AProva vez={p.vez} />
    </div>
  );
}

/** Sem o saldo que serve, sem a folha ou sem a venda, a conta não começa: a tela diz o que falta e até quando o extrato vai. */
function OQueFalta({ c, abrir }: { c: Caixa90Dias; abrir: Props['abrir'] }) {
  const semSaldo = c.faltam.some((f) => f.oQue === 'saldo');
  const folha = c.faltam.find((f) => f.oQue === 'folha' && f.obrigacaoId);
  return (
    <Faixa tom="aviso" titulo={tituloDoQueFalta(c.faltam)}>
      <ul className="space-y-1">
        {c.faltam.map((f) => (
          <li key={f.texto} className="break-words">
            {f.texto}
          </li>
        ))}
      </ul>
      <p className="mt-1">{semSaldo ? 'Sem o saldo, a conta não começa.' : 'Sem isso, a conta não começa.'}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {semSaldo && (
          <Button type="button" size="sm" onClick={() => abrir({ qual: 'saldo' })}>
            Dizer o saldo
          </Button>
        )}
        {folha && (
          <a href={`/financeiro?obrigacao=${encodeURIComponent(folha.obrigacaoId!)}`} className={buttonVariants({ size: 'sm', variant: semSaldo ? 'outline' : 'default' })}>
            Dizer o total da folha
          </a>
        )}
      </div>
    </Faixa>
  );
}

function AConta({ c, conta, se, lendo, aoEscolher, aoVer }: Props & { conta: ContaDoCaixa }) {
  const id = useId();
  const lista = conta.opcoes.filter((o) => o.naLista);
  return (
    <div className="space-y-4" aria-busy={lendo}>
      {conta.seMudou && <Faixa tom="info" aoVivo titulo="O caixa mudou">{conta.seMudou}</Faixa>}
      {conta.opcoes.some((o) => o.noESe) && (
        <div className="max-w-sm">
          <FiltroSelect
            id={`${id}-se`}
            rotulo="E se…"
            todos="Como está"
            opcoes={conta.opcoes.filter((o) => o.noESe).map((o) => ({ v: o.chave, rotulo: o.noSeletor }))}
            valor={se}
            aoMudar={(v) => aoEscolher(v as ChaveDaSaida | '')}
          />
        </div>
      )}
      <div role="status" aria-live="polite">
        <FaixaDoServidor faixa={conta.faixa} />
      </div>
      {c.avisos.length > 0 && (
        <Faixa tom="info" titulo={c.avisos.length === 1 ? 'O que ficou fora desta conta' : `${c.avisos.length} coisas para saber sobre esta conta`}>
          <ul className="list-disc space-y-1 pl-5">
            {c.avisos.map((a) => (
              <li key={a} className="break-words">
                {a}
              </li>
            ))}
          </ul>
        </Faixa>
      )}
      {(lista.length > 0 || conta.porque.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {lista.length > 0 && (
            <Quadrinho id={`${id}-resolve`} titulo="O que resolve">
              <Linhas>
                {lista.map((o, i) => (
                  <Linha key={o.chave} titulo={o.nome} texto={o.frase}>
                    <Button type="button" size="sm" variant={i ? 'outline' : 'default'} aria-label={`Ver: ${o.nome}`} onClick={() => aoVer({ gaveta: 'saida', chave: o.chave })}>
                      Ver
                    </Button>
                  </Linha>
                ))}
              </Linhas>
              <Dica>Do mais barato ao mais caro. Mudar uma data quase sempre custa menos do que pegar dinheiro.</Dica>
            </Quadrinho>
          )}
          {conta.porque.length > 0 && (
            <Quadrinho id={`${id}-porque`} titulo="Por que acontece">
              <ul className="list-disc space-y-2 pl-5">
                {conta.porque.map((t) => (
                  <li key={t} className="break-words">
                    {t}
                  </li>
                ))}
              </ul>
            </Quadrinho>
          )}
        </div>
      )}
      <Semanas c={c} semanas={conta.semanas} aoVer={aoVer} />
    </div>
  );
}

const SITUACOES: (Situacao<SemanaDoCaixa> & { v: SituacaoDaSemana })[] = (['falta', 'aperta', 'folga'] as const).map((v) => {
  const { nome, tom } = SITUACAO_DA_SEMANA[v];
  return { v, rotulo: nome, filtro: (s) => s.situacao === v, ...(tom === 'ok' ? {} : { tom: tom as 'critico' | 'aviso' }) };
});

function Semanas({ c, semanas, aoVer }: { c: Caixa90Dias; semanas: SemanaDoCaixa[]; aoVer: Props['aoVer'] }) {
  const id = useId();
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const prazos = prazosDaTela(c.ajuste.dias);
  const [prazo, setPrazo] = useState(prazos[0]);
  // Os ajustes mudaram quantos dias olhar: o prazo escolhido antes pode não existir mais.
  const dias = prazos.includes(prazo) ? prazo : prazos[0];
  const doPrazo = semanasAte(semanas, c.hoje, dias);
  const b = semAcento(busca);
  const base = doPrazo.filter((s) => !b || semAcento(textoDaSemana(s)).includes(b));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  return (
    <section className="space-y-3" aria-labelledby={`${id}-semanas`}>
      <TituloLista id={`${id}-semanas`} titulo="Semana a semana" total={doPrazo.length} mostrando={linhas.length} um="semana" varios="semanas" extra={`os próximos ${dias} dias`} />
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} />
      <Filtros>
        <FiltroBusca id={`${id}-busca`} valor={busca} aoMudar={setBusca} placeholder="Buscar pelo nome da conta" />
        {prazos.length > 1 && (
          <FiltroSelect id={`${id}-prazo`} rotulo="Mostrar" opcoes={prazos.map((d) => ({ v: String(d), rotulo: `${d} dias` }))} valor={String(dias)} aoMudar={(v) => setPrazo(Number(v))} />
        )}
      </Filtros>
      {linhas.length ? (
        <ListaDados<SemanaDoCaixa>
          legenda="O caixa previsto de cada semana, com o menor saldo"
          linhas={linhas}
          chave={(s) => s.id}
          nome={(s) => s.nome}
          colunas={[
            { titulo: 'Semana', classe: 'min-w-44', celula: (s) => <NomeComApoio nome={s.nome} apoio={s.marca} /> },
            { titulo: 'Entra', celula: (s) => <Reais centavos={s.entraCentavos} /> },
            { titulo: 'Sai', celula: (s) => <Reais centavos={s.saiCentavos} /> },
            {
              titulo: 'Menor saldo',
              celula: (s) => (
                <>
                  <Reais centavos={s.menor.centavos} />
                  <span className={`block text-xs ${texto2}`}>{s.menor.quando}</span>
                </>
              ),
            },
            { titulo: 'Situação', celula: (s) => <Selo tom={SITUACAO_DA_SEMANA[s.situacao].tom}>{SITUACAO_DA_SEMANA[s.situacao].nome}</Selo> },
          ]}
          acoes={(s) => [{ rotulo: 'Abrir', icone: Eye, aoClicar: () => aoVer({ gaveta: 'semana', id: s.id }) }]}
        />
      ) : (
        <Vazio
          aoLimpar={() => {
            setBusca('');
            setSit(-1);
          }}
        />
      )}
    </section>
  );
}

/** O que a pessoa já combinou e este caixa já conta. */
function Combinadas({ c, abrir }: { c: Caixa90Dias; abrir: Props['abrir'] }) {
  const id = useId();
  return (
    <Quadrinho id={id} titulo="Datas que você mudou">
      <Linhas>
        {c.combinadas.map((x) => (
          <Linha key={x.id} titulo={x.nome} texto={x.texto}>
            <Button type="button" size="sm" variant="outline" aria-label={`Voltar a data: ${x.nome}`} onClick={() => abrir({ qual: 'desfazer', combinada: x })}>
              Voltar a data
            </Button>
          </Linha>
        ))}
      </Linhas>
      <Dica>Contam só neste caixa. Em Contas a pagar, cada conta continua na data dela.</Dica>
    </Quadrinho>
  );
}

/** A previsão de cada dia, guardada, contra o que o extrato mostrou: é o que diz se dá para confiar na conta. Lê à parte, e a falha dela não tira o caixa. */
function AProva({ vez }: { vez: number }) {
  const id = useId();
  const { l, carregar } = useLeitura<ProvaDoCaixa>(apiCaixa.previsao, vez, 'Não consegui conferir as previsões guardadas agora.');
  if (l.tipo === 'lendo') return null;
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  const { faixa, disse, mostrou, erroMedioCentavos, placar, dica } = l.v;
  return (
    <Quadrinho id={id} titulo="Esta conta tem acertado?">
      {l.velha && <Falhou msg={`${l.velha} O que está abaixo é o que eu já tinha lido.`} tentar={carregar} />}
      {faixa && <FaixaDoServidor faixa={faixa} />}
      {disse && mostrou && (
        <Pares>
          <Par rotulo="Eu disse">
            <Reais centavos={disse.centavos} /> {disse.quando}
          </Par>
          <Par rotulo="O extrato mostrou">
            <Reais centavos={mostrou.centavos} /> {mostrou.quando}
          </Par>
          {erroMedioCentavos !== null && (
            <Par rotulo="Diferença de cada dia">
              <Reais centavos={erroMedioCentavos} /> em média, para mais ou para menos
            </Par>
          )}
        </Pares>
      )}
      {placar && <p className="break-words">{placar}</p>}
      <Dica>{dica}</Dica>
    </Quadrinho>
  );
}

function Apoio({ vez, abrir }: { vez: number; abrir: Props['abrir'] }) {
  const id = useId();
  const { l, carregar } = useLeitura<ApoioDoCaixa>(apiCaixa.apoio, vez, 'Não consegui ler as retiradas e a reserva agora.');
  if (l.tipo === 'lendo')
    return (
      <p role="status" className="text-sm">
        Lendo as retiradas e a reserva…
      </p>
    );
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  const { reserva, socios } = l.v;
  return (
    <div className="space-y-3">
      {l.velha && <Falhou msg={`${l.velha} O que está abaixo é o que eu já tinha lido.`} tentar={carregar} />}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {socios && (
          <Quadrinho id={`${id}-socios`} titulo="Retiradas dos sócios">
            {socios.retiradas.length ? (
              <Linhas>
                {socios.retiradas.map((r) => (
                  <Linha key={r.id} titulo={r.titulo} texto={r.texto}>
                    {r.anotada && <Selo>Anotada</Selo>}
                    <Button type="button" size="sm" variant={r.anotada ? 'ghost' : 'default'} aria-label={`${r.anotada ? 'Corrigir' : 'Dizer o que é'}: ${r.titulo}, ${r.quando}`} onClick={() => abrir({ qual: 'retirada', r, socios })}>
                      {r.anotada ? 'Corrigir' : 'Dizer o que é'}
                    </Button>
                  </Linha>
                ))}
              </Linhas>
            ) : (
              <p>
                Nenhuma no extrato, desde o começo do mês passado. Se uma ficou sem nome, marque como &quot;Retirada do dono&quot; em{' '}
                <Link href="/financeiro/banco" className="font-semibold underline">
                  Banco e repasses
                </Link>
                .
              </p>
            )}
            {socios.passaram && <Faixa tom="aviso">{socios.passaram}</Faixa>}
            {socios.resumo && <p className="break-words font-semibold">{socios.resumo}</p>}
            <Dica>{socios.dica}</Dica>
          </Quadrinho>
        )}
        <Quadrinho id={`${id}-reserva`} titulo="A reserva de dezembro">
          <Pares>
            {reserva.linhas.map((x) => (
              <Par key={x.titulo} rotulo={x.titulo}>
                {x.centavos === null ? x.falta : <Reais centavos={x.centavos} />}
              </Par>
            ))}
            {reserva.porMes && (
              <Par rotulo={reserva.porMes.titulo}>
                <Reais centavos={reserva.porMes.centavos} forte /> por mês
              </Par>
            )}
          </Pares>
          <Dica>{reserva.dica}</Dica>
        </Quadrinho>
      </div>
    </div>
  );
}
