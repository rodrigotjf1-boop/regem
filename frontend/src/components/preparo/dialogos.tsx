'use client';

import { useId, useState } from 'react';
import type { ApiError } from '@/lib/api';
import { apiPreparo } from '@/lib/api-quanto-preparar';
import {
  comALoja, comoFicaram, dasProximas, emQueUnidade, listaDaRecusa, MOTIVOS_DA_QUANTIDADE, MOTIVOS_DO_DIA, noCampo, noDia, nomeDaLoja, quantidade, quantidadeEscrita, aMais,
  type DataNaTela, type LinhaNaTela, type ListaDoPreparo, type LojaDoPreparo, type MotivoDaQuantidade, type MotivoDoDia, type NaoAbriu, type Nomeada,
} from '@/lib/quanto-preparar';
import { comMaiuscula, naLoja, quantos } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { Escolha, Quadro } from '@/components/cozinha/pecas';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import { Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Dica, useEnvio } from './pecas';

// OS DIÁLOGOS DO QUANTO PREPARAR: abrir as ordens, abrir uma com a quantidade da pessoa, dizer o que já tem, o que houve num dia e contar uma
// data. Nada se abre nem se grava antes do botão, e a porta confere tudo de novo com a conta daquela hora.

const chave = (l: { loja: string; item: string }) => `${l.loja}|${l.item}`;
type DoDialogo = { aoMudar: () => void; aoFechar: () => void };
export type ParaAbrir = LinhaNaTela & { fazer: number };

const QUEM_FAZ = 'Quem faz é quem está na escala.';

/**
 * As ordens da lista, com a quantidade que dá para mudar. O que a pessoa marcou e escreveu fica quando a lista relê por baixo; o que ela não
 * tocou acompanha a conta de agora. `unica`: a de uma linha só, do jeito que a conta diz.
 */
export function AbrirOrdens({ linhas, lojas, unica = false, aoVirOutraLista, aoAbrir, aoMudar, aoFechar }: DoDialogo & {
  linhas: readonly ParaAbrir[];
  lojas: readonly Nomeada[];
  unica?: boolean;
  /** A recusa da lista velha traz a de agora. */
  aoVirOutraLista?: (l: ListaDoPreparo) => void;
  aoAbrir: () => void;
}) {
  const id = useId();
  const [fora, setFora] = useState<ReadonlySet<string>>(new Set());
  const [escritas, setEscritas] = useState<Readonly<Record<string, string>>>({});
  const [naoAbriu, setNaoAbriu] = useState<readonly NaoAbriu[]>([]);
  const mudou = (e: ApiError): string | null => {
    if (e.code !== 'LISTA_MUDOU') return null;
    const nova = listaDaRecusa(e.details);
    if (nova && aoVirOutraLista) aoVirOutraLista(nova);
    else aoMudar();
    return e.message;
  };
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui abrir as ordens agora. Tente de novo: o que já abriu não abre outra vez.', aoMudar, aoFechar, perguntou: mudou });

  const vao = linhas.filter((l) => !fora.has(chave(l))).map((l) => ({ l, lida: chave(l) in escritas ? quantidadeEscrita(escritas[chave(l)], l.unidade) : { valor: l.fazer } }));
  const abrir = () =>
    void mandar(
      () => apiPreparo.abrir(vao.flatMap(({ l, lida }) => ('valor' in lida ? [{ loja: l.loja, item: l.item, fazer: l.fazer, quantidade: lida.valor }] : []))),
      (r) => {
        const { abriu, jaEstavam } = comoFicaram(r, lojas);
        if (abriu) toast.success(abriu);
        if (jaEstavam) toast.info(jaEstavam, 9000);
        if (abriu || jaEstavam) aoAbrir();
        setNaoAbriu(r.naoAbriu);
        return r.naoAbriu.length ? 'fica' : undefined;
      },
    );

  return (
    <Quadro
      titulo={unica ? 'Abrir a ordem' : 'Abrir as ordens'}
      botao={unica || !vao.length ? 'Abrir' : `Abrir ${quantos(vao.length, 'ordem', 'ordens')}`}
      pronto={vao.length > 0 && vao.every(({ lida }) => 'valor' in lida)}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={abrir}
    >
      {naoAbriu.length > 0 && (
        <Faixa tom="aviso" titulo="Não abriram" aoVivo>
          <ul className="list-disc space-y-1 pl-5">
            {naoAbriu.map((n) => (
              <li key={chave(n)} className="break-words">
                {comALoja(n.nome, n.loja, lojas)}: {n.motivo}
              </li>
            ))}
          </ul>
        </Faixa>
      )}
      {!linhas.length && <p className="break-words">Nenhuma ordem para abrir agora.</p>}
      {unica
        ? linhas.map((l) => (
            <p key={chave(l)} className="break-words">
              {comALoja(l.nome, l.loja, lojas)}: <b>{quantidade(l.fazer, l.unidade)}</b>
              {l.comecarAs && `, às ${l.comecarAs}`}.
            </p>
          ))
        : linhas.length > 0 && (
            <ul className="divide-y divide-border">
              {linhas.map((l) => {
                const k = chave(l);
                const vai = !fora.has(k);
                const lida = vai ? vao.find((v) => v.l === l)!.lida : null;
                const erroDela = lida && 'erro' in lida ? lida.erro : null;
                const nome = comALoja(l.nome, l.loja, lojas);
                return (
                  <li key={k} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5 first:pt-0">
                    <label htmlFor={`${id}-${k}`} className="flex min-h-11 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3">
                      <input
                        id={`${id}-${k}`}
                        type="checkbox"
                        checked={vai}
                        onChange={() => setFora((f) => new Set(f.has(k) ? [...f].filter((x) => x !== k) : [...f, k]))}
                        className="h-5 w-5 flex-none accent-[hsl(var(--primary))]"
                      />
                      <span className="min-w-0 break-words">
                        <b>{nome}</b>
                        {l.comecarAs && <span className="block text-xs">Começa às {l.comecarAs}</span>}
                      </span>
                    </label>
                    <span className="flex flex-none items-center gap-2">
                      <Input
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        className="w-24 text-right font-mono"
                        disabled={!vai}
                        aria-label={`Quanto fazer de ${nome}, em ${emQueUnidade(l.unidade)}`}
                        aria-invalid={erroDela ? true : undefined}
                        aria-describedby={erroDela ? `${id}-${k}-erro` : undefined}
                        value={escritas[k] ?? noCampo(l.fazer)}
                        onChange={(e) => setEscritas((x) => ({ ...x, [k]: e.target.value }))}
                      />
                      <span>{emQueUnidade(l.unidade)}</span>
                    </span>
                    {erroDela && (
                      <p id={`${id}-${k}-erro`} className="basis-full break-words text-xs font-semibold text-destructive">
                        {erroDela}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
      <Dica>{linhas.length > 1 ? `Vão para a parte "Ordens". ${QUEM_FAZ}` : `Vai para a parte "Ordens". ${QUEM_FAZ}`}</Dica>
    </Quadro>
  );
}

/** Uma ordem com a quantidade que a pessoa decidiu: a da conta mudada, ou a do item em que a conta só mostra. */
export function AbrirUma({ linha: l, hoje, nome, aoAbrir, aoMudar, aoFechar }: DoDialogo & { linha: LinhaNaTela; hoje: string; nome: string; aoAbrir: () => void }) {
  const id = useId();
  const daConta = l.situacao === 'abrir' || l.conta === 'vivo' ? l.fazer : null;
  const [texto, setTexto] = useState(noCampo(daConta ?? l.semanaPassada?.saiu ?? l.fazer));
  // No item em que a conta não vale, a quantidade à mão é o de sempre, e não a exceção de hoje.
  const [motivo, setMotivo] = useState<MotivoDaQuantidade | ''>(l.situacao === 'abrir' ? '' : 'Outro motivo');
  const [soHoje, setSoHoje] = useState(false);
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui abrir a ordem agora. Tente de novo.', aoMudar, aoFechar });
  const lida = quantidadeEscrita(texto, l.unidade);
  const erroDela = 'erro' in lida && texto.trim() ? lida.erro : undefined;
  const dica = [
    l.fazer ? `A conta diz ${quantidade(l.fazer, l.unidade)}.` : '',
    l.semanaPassada ? `${comMaiuscula(noDia(l.semanaPassada.dia, hoje))}, saíram ${quantidade(l.semanaPassada.saiu, l.unidade)}.` : '',
  ].filter(Boolean).join(' ');
  return (
    <Quadro
      titulo={nome}
      botao="Abrir a ordem"
      pronto={'valor' in lida && !!motivo}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => {
        if (!('valor' in lida) || !motivo) return;
        void mandar(
          () => apiPreparo.abrirUma({ loja: l.loja, item: l.item, quantidade: lida.valor, motivo, soHoje }),
          (r) => {
            toast.success('Ordem aberta com a sua quantidade.');
            if (r.anotado === false) toast.info('A ordem está aberta. Só não consegui anotar que o dia de hoje fica fora da conta.', 9000);
            aoAbrir();
          },
        );
      }}
    >
      <Campo id={`${id}-quanto`} rotulo={`Quanto fazer, em ${emQueUnidade(l.unidade)}`} dica={dica || undefined} erro={erroDela}>
        <Input id={`${id}-quanto`} type="text" inputMode="decimal" autoComplete="off" data-foco-inicial className="max-w-40 font-mono" value={texto} onChange={(e) => setTexto(e.target.value)} {...ligado(`${id}-quanto`, { dica, erro: erroDela })} />
      </Campo>
      <Campo id={`${id}-motivo`} rotulo="Por quê">
        <Select
          id={`${id}-motivo`}
          value={motivo}
          onChange={(e) => {
            const m = e.target.value as MotivoDaQuantidade | '';
            setMotivo(m);
            setSoHoje(m !== '' && m !== 'Outro motivo');
          }}
        >
          <option value="" disabled>
            Escolha
          </option>
          {MOTIVOS_DA_QUANTIDADE.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </Select>
      </Campo>
      <Marca id={`${id}-hoje`} marcada={soHoje} aoMudar={setSoHoje}>
        É só hoje
      </Marca>
      <Dica>Se for só hoje, este dia não entra na conta {dasProximas(hoje)}.</Dica>
    </Quadro>
  );
}

export type OQueSeTem = { loja: string; item: string; nome: string; unidade: string; tem: number | null; dito: boolean };
/** O que está pronto, ou já descongelado: o que a pessoa contou vale até o fim do dia. */
export function OQueJaTem({ de, congelado = false, aoMudar, aoFechar }: DoDialogo & { de: OQueSeTem; congelado?: boolean }) {
  const id = useId();
  const [texto, setTexto] = useState(noCampo(de.tem));
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui guardar agora. Tente de novo.', aoMudar, aoFechar });
  const lida = quantidadeEscrita(texto, de.unidade, true);
  const erroDela = 'erro' in lida && texto.trim() ? lida.erro : undefined;
  const gravar = (quanto: number | null) => void mandar(() => apiPreparo.tem(de.loja, de.item, quanto), () => void toast.success('Conta refeita.'));
  return (
    <Quadro
      titulo={congelado ? 'O que já está descongelado' : 'O que já tem pronto'}
      botao="Salvar"
      pronto={'valor' in lida}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => 'valor' in lida && gravar(lida.valor)}
    >
      <Campo id={id} rotulo={`${de.nome}, em ${emQueUnidade(de.unidade)}`} dica="Só o que está dentro da validade da etiqueta. O que venceu vai para o lixo." erro={erroDela}>
        <Input id={id} type="text" inputMode="decimal" autoComplete="off" data-foco-inicial className="max-w-40 font-mono" value={texto} onChange={(e) => setTexto(e.target.value)} {...ligado(id, { dica: true, erro: erroDela })} />
      </Campo>
      {de.dito && (
        <div className="space-y-2">
          <Dica>{congelado ? 'Este número foi dito por alguém da loja hoje.' : 'Este número foi dito por alguém da loja hoje, e vale no lugar do estoque.'}</Dica>
          <Button type="button" size="sm" variant="outline" disabled={enviando} onClick={() => gravar(null)}>
            Apagar o que foi dito
          </Button>
        </div>
      )}
    </Quadro>
  );
}

export type DiaQueHouve = { loja: string; nome: string; dia: string };
const ACABOU = 'Acabou antes de fechar';
/** O motivo do dia tira o dia da conta; o item que acabou não tira: a conta completa o que faltou vender. */
export function OQueHouve({ dias, ontem, itens, hoje, aoMudar, aoFechar }: DoDialogo & {
  dias: readonly DiaQueHouve[];
  /** "ontem" no título; senão, o dia. */
  ontem: boolean;
  itens: readonly { loja: string; item: string; nome: string }[];
  hoje: string;
}) {
  const id = useId();
  const [loja, setLoja] = useState(dias[0]?.loja ?? '');
  const [qual, setQual] = useState<MotivoDoDia | typeof ACABOU | null>(null);
  const [item, setItem] = useState('');
  const [hora, setHora] = useState('');
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui anotar agora. Tente de novo.', aoMudar, aoFechar });
  const alvo = dias.find((d) => d.loja === loja) ?? dias[0];
  const dela = itens.filter((i) => i.loja === alvo?.loja).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  if (!alvo) return null;
  const acabou = qual === ACABOU;
  return (
    <Quadro
      titulo={ontem ? 'O que houve ontem?' : `O que houve ${noDia(alvo.dia, hoje)}?`}
      botao="Salvar"
      pronto={acabou ? !!item && !!hora : qual !== null}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => {
        if (!qual) return;
        const { loja: l, dia } = alvo;
        void mandar(
          () => apiPreparo.anotarDia(qual === ACABOU ? { loja: l, dia, tipo: 'acabou', item, hora } : { loja: l, dia, tipo: 'fora', motivo: qual }),
          () => void toast.success('Anotado.'),
        );
      }}
    >
      {dias.length > 1 && (
        <Campo id={`${id}-loja`} rotulo="Loja">
          <Select
            id={`${id}-loja`}
            value={alvo.loja}
            onChange={(e) => {
              setLoja(e.target.value);
              setItem('');
            }}
          >
            {dias.map((d) => (
              <option key={d.loja} value={d.loja}>
                {d.nome}
              </option>
            ))}
          </Select>
        </Campo>
      )}
      <Escolha
        rotulo={dias.length > 1 ? 'O que houve' : `O que houve ${naLoja(alvo.nome)}`}
        opcoes={[
          ...MOTIVOS_DO_DIA.map((m) => ({ id: m, nome: m, texto: m === 'Faltou outro produto' ? 'A venda foi para este.' : undefined })),
          { id: ACABOU, nome: ACABOU, texto: 'Diga o que acabou e a que horas.' },
        ]}
        valor={qual}
        aoMudar={setQual}
      />
      {acabou && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Campo id={`${id}-item`} rotulo="O que acabou">
            <Select id={`${id}-item`} value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="" disabled>
                Escolha
              </option>
              {dela.map((i) => (
                <option key={i.item} value={i.item}>
                  {i.nome}
                </option>
              ))}
            </Select>
          </Campo>
          <Campo id={`${id}-hora`} rotulo="A que horas">
            <Input id={`${id}-hora`} type="time" className="max-w-40 font-mono" value={hora} onChange={(e) => setHora(e.target.value)} />
          </Campo>
        </div>
      )}
      <Dica>{acabou ? 'Com a hora, a conta completa o que faltou vender naquele dia.' : `Com o motivo, este dia não atrapalha a conta ${dasProximas(alvo.dia)}.`}</Dica>
    </Quadro>
  );
}

/** Contar a data que a loja viveu poucas vezes. Quem decide é a pessoa, com o tamanho da mudança na frente. */
export function ContarAData({ loja, data, exemplo, lojas, aoMudar, aoFechar }: DoDialogo & {
  loja: LojaDoPreparo;
  data: DataNaTela;
  exemplo: { nome: string; unidade: string; de: number; para: number } | null;
  lojas: readonly Nomeada[];
}) {
  const { enviando, erro, mandar } = useEnvio({ falha: 'Não consegui mudar a conta agora. Tente de novo.', aoMudar, aoFechar });
  const quando = data.dia === loja.hoje ? 'hoje' : 'amanhã';
  return (
    <Quadro
      titulo={`Contar ${data.nome}?`}
      botao="Contar"
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar(() => apiPreparo.anotarDia({ loja: loja.id, dia: data.dia, tipo: 'contar' }), () => void toast.success(`A conta de ${quando} mudou.`))}
    >
      <p className="break-words">
        {data.vezes === 1 ? 'Naquele dia' : 'Nesses dias'}, a loja vendeu {aMais(data.variacao)}, e é isso que passa a valer para {quando}.
        {exemplo && ` ${comALoja(exemplo.nome, loja.id, lojas)}: de ${quantidade(exemplo.de, exemplo.unidade)} para ${quantidade(exemplo.para, exemplo.unidade)}.`}
      </p>
      <Dica>{data.vezes === 1 ? 'Foi uma vez só' : `Foram só ${data.vezes} vezes`}. Pode ser acaso, e a escolha é sua.</Dica>
      {lojas.length > 1 && <Dica>Vale só para {nomeDaLoja(loja.id, lojas)}.</Dica>}
    </Quadro>
  );
}
