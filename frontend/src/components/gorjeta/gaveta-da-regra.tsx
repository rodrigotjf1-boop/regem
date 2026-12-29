'use client';

import { useId, useState } from 'react';
import { apiGorjeta } from '@/lib/api-gorjeta';
import {
  FORMAS,
  funcoesDoFormulario,
  ORIGENS,
  PONTOS,
  pontosEscritos,
  semPartirValor,
  type CorpoDaRegra,
  type FuncaoNaRegra,
  type FuncaoNoFormulario,
  type RegraNaTela,
} from '@/lib/gorjeta';
import { diaBr, plural, type Fonte, type OndeFica } from '@/lib/prazos-pessoas';
import { cn } from '@/lib/utils';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { GavetaDeEditar, Lido } from '@/components/saude-trabalho/gaveta-de-editar';
import { Chave } from '@/components/ui/chave';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';

// COMO A GORJETA SE DIVIDE NESTA LOJA (DP-12 e DP-13): a forma, de onde vem a regra, o que fica na loja e os pontos de cada função. O Regem não
// escolhe por ninguém: nasce sem regra, e o que a loja pode guardar é o que a convenção deixa. Vale para os meses que ainda não fecharam.

interface Campos {
  forma: CorpoDaRegra['forma'];
  origem: CorpoDaRegra['origem'];
  retem: number;
  funcoes: FuncaoNoFormulario[];
}
const camposDe = (r: RegraNaTela): Campos => ({ forma: r.forma ?? 'nenhuma', origem: r.origem, retem: r.retem, funcoes: funcoesDoFormulario(r.funcoes) });

/** O que vai ao servidor. Nulo: um número de pontos não serve. */
function corpoDe(c: Campos): CorpoDaRegra | null {
  const semRegra = c.forma === 'nenhuma';
  const funcoes: CorpoDaRegra['funcoes'] = [];
  for (const { id, entra, pontos } of c.funcoes) {
    const n = pontosEscritos(pontos);
    if (n === undefined) return null;
    funcoes.push({ id, entra, pontos: n });
  }
  return { forma: c.forma, origem: semRegra ? null : c.origem, retem: semRegra ? 0 : c.retem, funcoes };
}

const RADIO = 'mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]';
const CAIXA = 'flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3';

/** O id de uma opção: a gaveta é uma só na tela, e é por ele que o cursor vai à pergunta que faltou. */
const idDaOpcao = (grupo: string, v: string | number): string => `regra-${grupo}-${v}`;

/** Uma escolha entre poucas. O nome do grupo diz a pergunta ao leitor de tela. */
function Escolha<V extends string | number>({
  grupo,
  titulo,
  opcoes,
  valor,
  aoMudar,
  erro,
  children,
}: {
  grupo: string;
  titulo: string;
  opcoes: readonly { v: V; nome: string; nota?: string }[];
  valor: V | null;
  aoMudar: (v: V) => void;
  erro?: string;
  children?: React.ReactNode;
}) {
  return (
    <fieldset className="min-w-0 space-y-2" aria-describedby={erro ? `regra-${grupo}-erro` : undefined}>
      <legend className="mb-1 font-bold">{titulo}</legend>
      {opcoes.map((o) => (
        <label key={String(o.v)} htmlFor={idDaOpcao(grupo, o.v)} className={CAIXA}>
          <input id={idDaOpcao(grupo, o.v)} type="radio" name={`regra-${grupo}`} checked={valor === o.v} onChange={() => aoMudar(o.v)} className={RADIO} />
          <span className="min-w-0">
            <b>{o.nome}</b>
            {o.nota && <span className={`block break-words ${texto2}`}>{o.nota}</span>}
          </span>
        </label>
      ))}
      {erro && (
        <p id={`regra-${grupo}-erro`} role="alert" className="break-words font-semibold text-destructive">
          {erro}
        </p>
      )}
      {children}
    </fieldset>
  );
}

function DaFonte({ fonte }: { fonte: Fonte }) {
  return (
    <span className={`block text-xs ${texto2}`}>
      <a href={fonte.url} target="_blank" rel="noopener noreferrer" className="underline">
        {fonte.nome}
        <span className="sr-only"> (abre em outra aba)</span>
      </a>
      , lida em {diaBr(fonte.lidaEm)}
    </span>
  );
}
/** Noutra aba: sair daqui perderia o que ainda não foi salvo. */
const Resolver = ({ onde }: { onde: OndeFica }) => (
  <a href={onde.rota} target="_blank" rel="noopener noreferrer" className="inline-block min-h-6 break-words font-semibold underline">
    {onde.texto}
    <span className="sr-only"> (abre em outra aba)</span>
  </a>
);

const quantoFica = (n: number): string => (n ? `${n}%` : 'Nada');

function OQueFica({ r, valor, aoMudar }: { r: RegraNaTela; valor: number; aoMudar: (v: number) => void }) {
  const { ate, porque, onde, opcoes } = r.reter;
  // A regra gravada pode dizer mais do que a convenção deixa hoje: ela aparece, para a pessoa ver o que tem de mudar.
  const todas = [...new Set([...opcoes, r.retem])].sort((a, b) => a - b);
  const titulo = 'Fica na loja, para os encargos';
  const porQue = (
    <>
      {porque && (
        <Faixa tom="info">
          <p>{porque}</p>
          {onde && <Resolver onde={onde} />}
        </Faixa>
      )}
      {r.imposto && (
        <Faixa tom="info" titulo="O que muda na conta do imposto">
          <p>{semPartirValor(r.imposto.texto)}</p>
          {r.imposto.onde && <Resolver onde={r.imposto.onde} />}
          <DaFonte fonte={r.imposto.fonte} />
        </Faixa>
      )}
    </>
  );
  if (todas.length === 1)
    return (
      <div className="space-y-2">
        <p>
          <b className="block">{titulo}</b>
          {quantoFica(todas[0])}.
        </p>
        {porQue}
      </div>
    );
  return (
    <Escolha
      grupo="retem"
      titulo={titulo}
      opcoes={todas.map((n) => ({ v: n, nome: quantoFica(n), nota: n > ate ? 'Acima do que a loja pode guardar hoje.' : undefined }))}
      valor={valor}
      aoMudar={aoMudar}
    >
      {porQue}
    </Escolha>
  );
}

function Funcao({ f, c, comPontos, aoMudar }: { f: FuncaoNaRegra; c: FuncaoNoFormulario; comPontos: boolean; aoMudar: (novo: Partial<FuncaoNoFormulario>) => void }) {
  const id = useId();
  const ruim = pontosEscritos(c.pontos) === undefined;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-44">
        <b className="block break-words">{f.nome}</b>
        <span className={`block break-words ${texto2}`}>
          {plural(f.pessoas, 'pessoa', 'pessoas')}
          {f.gerencia && '. É da gerência'}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-3">
        {comPontos && c.entra && (
          <span className="space-y-1">
            <span className="flex items-center gap-2">
              <Label htmlFor={id}>
                Pontos<span className="sr-only"> de {f.nome}</span>
              </Label>
              <Input
                id={id}
                value={c.pontos}
                maxLength={3}
                inputMode="numeric"
                autoComplete="off"
                aria-invalid={ruim || undefined}
                aria-describedby={ruim ? `${id}-erro` : undefined}
                onChange={(e) => aoMudar({ pontos: e.target.value })}
                className="w-20 font-mono"
              />
            </span>
            {ruim && (
              <span id={`${id}-erro`} role="alert" className="block text-xs font-semibold text-destructive">
                De {PONTOS.min} a {PONTOS.max}, sem vírgula.
              </span>
            )}
          </span>
        )}
        <span className="inline-flex items-center gap-1.5">
          <span className="text-xs font-bold" aria-hidden="true">
            {c.entra ? 'Entra' : 'Não entra'}
          </span>
          <Chave ligada={c.entra} aoMudar={(entra) => aoMudar({ entra })} rotulo={`${f.nome} entra na divisão`} comTexto={false} />
        </span>
      </span>
    </li>
  );
}

function Formulario({ r, c, faltaOrigem, aoMudar }: { r: RegraNaTela; c: Campos; faltaOrigem: boolean; aoMudar: (novo: Partial<Campos>) => void }) {
  const comRegra = c.forma !== 'nenhuma';
  const porHoras = c.forma === 'horas';
  const semPontos = porHoras ? r.funcoes.filter((_, i) => c.funcoes[i].entra && !c.funcoes[i].pontos.trim()).map((f) => f.nome) : [];
  const mudarFuncao = (id: string, novo: Partial<FuncaoNoFormulario>) => aoMudar({ funcoes: c.funcoes.map((f) => (f.id === id ? { ...f, ...novo } : f)) });
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p className="break-words">
          {r.lei.texto}
          <DaFonte fonte={r.lei.fonte} />
        </p>
        {r.clausula && (
          <Faixa tom="info" titulo="A convenção desta loja diz">
            <p>{r.clausula.valor}</p>
            {(r.clausula.onde || r.clausula.nota) && <p className={`text-xs ${texto2}`}>{[r.clausula.nota, r.clausula.onde].filter(Boolean).join('. ')}</p>}
          </Faixa>
        )}
        {r.confirmada && <p className={texto2}>{r.confirmada}.</p>}
      </div>

      <Escolha grupo="forma" titulo="Como dividir" opcoes={FORMAS} valor={c.forma} aoMudar={(forma) => aoMudar({ forma })} />

      {comRegra && (
        <>
          <Escolha grupo="origem" titulo="De onde vem a regra" opcoes={ORIGENS} valor={c.origem} aoMudar={(origem) => aoMudar({ origem })} erro={faltaOrigem ? 'Diga de onde vem a regra.' : undefined} />
          <OQueFica r={r} valor={c.retem} aoMudar={(retem) => aoMudar({ retem })} />
          <section aria-labelledby="regra-funcoes" className="space-y-3">
            <div>
              <h3 id="regra-funcoes" className="font-bold">
                Quem entra na divisão
              </h3>
              <p className={`break-words ${texto2}`}>
                {porHoras ? `Os pontos são da função, de ${PONTOS.min} a ${PONTOS.max}. Com o mesmo número em todas, conta só a hora.` : 'Por igual, os pontos e as horas não entram na conta.'}
              </p>
            </div>
            {r.funcoes.length > 0 ? (
              <ul className="divide-y divide-border">
                {r.funcoes.map((f, i) => (
                  <Funcao key={f.id} f={f} c={c.funcoes[i]} comPontos={porHoras} aoMudar={(novo) => mudarFuncao(f.id, novo)} />
                ))}
              </ul>
            ) : (
              <p className="break-words">Nenhuma pessoa desta loja tem função no cadastro. Ponha em Cadastros › Colaboradores.</p>
            )}
            {semPontos.length > 0 && (
              <Faixa tom="ouro" titulo="Faltam os pontos">
                <p>
                  {semPontos.join(', ')}. Dá para confirmar assim, mas a parte de cada um só sai quando todas tiverem.
                </p>
              </Faixa>
            )}
          </section>
        </>
      )}
      <p className={cn('break-words', texto2)}>Vale para os meses que ainda não fecharam. Fica no histórico, com o seu nome e o dia.</p>
    </div>
  );
}

export function GavetaDaRegra({ loja, voltarPara, aoFechar, aoGravar }: { loja: { id: string; nome: string }; voltarPara: string; aoFechar: () => void; aoGravar: (mensagem: string) => void }) {
  const leitura = useLeitura<RegraNaTela>(() => apiGorjeta.regra(loja.id), 0, 'Não consegui ler a regra agora.');
  const envio = useEnvio();
  /** O que a pessoa mexeu, por cima do que está guardado. */
  const [mexido, setMexido] = useState<Campos | null>(null);
  const [tentou, setTentou] = useState(false);
  const r = leitura.l.tipo === 'ok' ? leitura.l.v : null;
  const campos = mexido ?? (r && camposDe(r));
  const corpo = campos && corpoDe(campos);
  const mudou = !!r && !!mexido && JSON.stringify(corpo) !== JSON.stringify(corpoDe(camposDe(r)));
  const semOrigem = !!campos && campos.forma !== 'nenhuma' && !campos.origem;

  const enviar = () => {
    if (!r || !corpo) return;
    if (semOrigem) {
      setTentou(true);
      document.getElementById(idDaOpcao('origem', ORIGENS[0].v))?.focus();
      return;
    }
    void envio.mandar(
      { loja: loja.id, versao: r.versao, ...corpo },
      (pedido) => apiGorjeta.confirmarRegra({ loja: loja.id, versao: r.versao, pedido, ...corpo }),
      (f) => aoGravar(f.repetido ? 'Já estava gravado.' : f.mensagem),
      (e) => {
        // Outra pessoa mudou no meio: os campos voltam ao que está guardado agora, e o motivo fica escrito embaixo.
        const agora = doErro<{ regra: RegraNaTela }>(e).regra;
        if (e.code !== 'REGRA_MUDOU' || !agora) return false;
        leitura.trocar(agora);
        setMexido(null);
        setTentou(false);
        return false;
      },
    );
  };
  return (
    <GavetaDeEditar
      titulo={`Como a gorjeta se divide, ${loja.nome}`}
      confirmar="Confirmar a regra"
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={mudou ? 'a regra que você mudou' : ''}
      pronto={mudou && !!corpo}
      aoFechar={aoFechar}
      aoSalvar={enviar}
    >
      <Lido leitura={leitura}>{(v) => <Formulario r={v} c={mexido ?? camposDe(v)} faltaOrigem={tentou && semOrigem} aoMudar={(novo) => setMexido({ ...(mexido ?? camposDe(v)), ...novo })} />}</Lido>
    </GavetaDeEditar>
  );
}
