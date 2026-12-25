'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { apiLeitor, type AditivoDoPapel, type CampoLido, type FichaDoPapel, type LinhaDoPapel, type TextoParaMandar } from '@/lib/api-leitor';
import type { PapelDetalhe } from '@/lib/api-vencimentos';
import { ehDaEscala, emQuanto } from '@/lib/ficha-do-papel';
import { ehContaDeConsumo } from '@/lib/guardar-papel';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { dataCheia, diasEntre, tamanhoDoArquivo } from '../partes';
import { Faixa, Secao, abrirArquivo } from '../pecas';
import { ListaDeDatas, Pontos } from './conferir-o-papel';
import { DialogoDoTexto } from './dialogo-do-texto';
import { OPagamento } from './fim-da-leitura';

// LEITOR DE DOCUMENTOS — o que a gaveta do papel ganha (protótipo `mockups/regem-leitor-de-documentos.html`, "Depois de guardado"): a
// próxima data na faixa do alto, as datas com a conta, o que conferir com "Já conferi", o que o papel diz com a página, os aditivos e
// o texto para copiar. Sem a ficha, o preço de ler e "Ler agora".

export type PapelComFicha = Extract<FichaDoPapel, { situacao: 'lida' }>;
export type AgirNoPapel = (qual: string, fazer: () => Promise<unknown>, feito: string) => Promise<boolean>;

const LINK = 'min-h-11 rounded-sm text-left font-semibold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';
const DIA = { day: '2-digit', month: '2-digit', year: 'numeric' } as const;

/** O auto resolvido: o que foi feito, quem anotou e o "Desfazer". */
export function FaixaDoResolvido({ p, ocupado, aoDesfazer }: { p: PapelDetalhe; ocupado: boolean; aoDesfazer: () => void }) {
  const { encerrado } = p;
  if (!encerrado) return null;
  return (
    <Faixa tom="ok" titulo={encerrado.frase}>
      <span className="block">
        Os avisos deste papel pararam. Anotado{encerrado.quem ? ` por ${encerrado.quem}` : ''} em {dataHoraNaLoja(encerrado.em, DIA)}.
      </span>
      <button type="button" className={LINK} disabled={ocupado} onClick={aoDesfazer}>
        Desfazer
      </button>
    </Faixa>
  );
}

/** A faixa do alto do papel lido. `null` = a situação já tem a faixa dela ("Em andamento"). */
export function FaixaDoPapelLido({ p, leitura }: { p: PapelDetalhe; leitura: PapelComFicha }) {
  if (leitura.suspeito)
    return (
      <Faixa tom="aviso" titulo="Guardado como suspeito">
        Sem data e sem conta: ele não avisa nem entra em lugar nenhum.
      </Faixa>
    );
  const proxima = [...leitura.datas].sort((a, b) => a.dia.localeCompare(b.dia)).find((d) => d.dia >= p.hoje);
  const texto = proxima ? `${proxima.nome}: ${dataCheia(proxima.dia)}, ${emQuanto(diasEntre(p.hoje, proxima.dia))}.` : 'Sem data à frente.';
  const { vale, conferir } = leitura;
  switch (p.situacao) {
    case 'vencido':
      return (
        <Faixa tom="critico" titulo={vale ? `Passou: ${vale.nome}, ${dataCheia(vale.dia)}` : `Venceu em ${dataCheia(p.venceEm)}`}>
          {texto}
        </Faixa>
      );
    case 'passou':
      return (
        <Faixa tom="aviso" titulo={`O último dia seguro foi ${dataCheia(p.diaSeguro)}`}>
          {texto}
        </Faixa>
      );
    case 'chegando':
      return (
        <Faixa tom="aviso" titulo="Está chegando">
          {texto}
        </Faixa>
      );
    case 'para_conferir': {
      const clausulas = conferir.filter((l) => l.advogado).length;
      const pontos = conferir.length === 1 ? 'Um ponto para conferir' : `${conferir.length} pontos para conferir`;
      return (
        <Faixa tom="aviso" titulo={clausulas === 1 ? 'Uma cláusula para o advogado ver' : clausulas ? `${clausulas} cláusulas para o advogado ver` : pontos}>
          {texto}
        </Faixa>
      );
    }
    case 'em_dia':
      // A conta de consumo não tem aviso aqui: dizer "Em dia" de uma conta vencida enganaria.
      if (ehContaDeConsumo(p.tipo))
        return (
          <Faixa tom="neutro" titulo="Guardada para o consumo do mês">
            {proxima ? texto : p.venceEm ? `Venceu em ${dataCheia(p.venceEm)}.` : 'Sem a data do vencimento.'} O aviso do pagamento não sai daqui.
          </Faixa>
        );
      return (
        <Faixa tom="ok" titulo="Em dia">
          {texto}
        </Faixa>
      );
    default:
      return null;
  }
}

/** O papel guardado antes, ou guardado sem ler. */
export function SemFicha({ leitura, ocupado, aoLer }: { leitura: Extract<FichaDoPapel, { situacao: 'sem_ler' }>; ocupado: boolean; aoLer: (() => void) | null }) {
  return (
    <Faixa tom="info" titulo="Este papel ainda não tem ficha">
      <span className="block break-words">{leitura.frase}</span>
      {leitura.podeLer && aoLer && (
        <Button type="button" size="sm" className="mt-2" disabled={ocupado} onClick={aoLer}>
          Ler agora
        </Button>
      )}
    </Faixa>
  );
}

/** As datas que valem. O contrato que ainda não foi lido pode ter as do aditivo dele. */
export function AsDatas({ p, leitura, aoAbrirOutro }: { p: PapelDetalhe; leitura: FichaDoPapel; aoAbrirOutro: (id: string) => void }) {
  const { datasDoAditivo } = p;
  if (!leitura.datas.length && !(leitura.situacao === 'lida' && leitura.ficha?.campos.length)) return null;
  return (
    <Secao titulo="As datas">
      {datasDoAditivo && (
        <p className="break-words text-sm">
          Valem as datas do aditivo:{' '}
          <button type="button" className={LINK} onClick={() => aoAbrirOutro(datasDoAditivo.id)}>
            {datasDoAditivo.nome}
          </button>
        </p>
      )}
      <ListaDeDatas datas={leitura.datas} seguro={leitura.vale?.diaSeguro ?? null} folgaDias={leitura.vale?.folgaDias ?? p.folgaDias} hoje={p.hoje} />
    </Secao>
  );
}

/** "Para conferir", com "Já conferi" em cada linha; as que alguém já conferiu ficam guardadas embaixo, com quem e quando. */
export function ParaConferirNoPapel({ p, leitura, ocupado, agir }: { p: PapelDetalhe; leitura: PapelComFicha; ocupado: boolean; agir: AgirNoPapel }) {
  const { conferir, conferidas, mandar } = leitura;
  const [texto, setTexto] = useState<TextoParaMandar | null>(null);
  const secao = useRef<HTMLDivElement>(null);
  const eram = useRef(conferir.length);
  // A linha conferida sai da lista com o botão que estava em foco: o foco volta para a seção.
  useEffect(() => {
    if (eram.current !== conferir.length && (!document.activeElement || document.activeElement === document.body)) secao.current?.focus();
    eram.current = conferir.length;
  }, [conferir.length]);
  if (!conferir.length && !conferidas.length && !mandar) return null;

  const marcar = (l: Pick<LinhaDoPapel, 'chave' | 'marca'>, conferi: boolean) =>
    agir(`conferi-${l.chave}`, () => apiLeitor.conferi(p.id, { chave: l.chave, marca: l.marca, conferi }), conferi ? 'Anotado: já conferido.' : 'Voltou para "Para conferir".');

  return (
    <Secao titulo="Para conferir">
      <div ref={secao} tabIndex={-1} className="space-y-3 outline-none">
        {conferir.length > 0 ? (
          <Pontos linhas={conferir}>
            {(i) => (
              <Button type="button" variant="outline" size="sm" className="mt-1 flex" disabled={ocupado} aria-label={`Já conferi: ${conferir[i].titulo}`} onClick={() => void marcar(conferir[i], true)}>
                Já conferi
              </Button>
            )}
          </Pontos>
        ) : (
          <p className={`text-sm ${texto2}`}>Nada para conferir agora.</p>
        )}
        {mandar && (
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setTexto(mandar)}>
            {mandar.titulo}
          </Button>
        )}
        {conferidas.length > 0 && (
          <details className="rounded-md border border-border">
            <summary className="flex min-h-11 cursor-pointer items-center px-3 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Já conferidos ({conferidas.length})
            </summary>
            <ul className="space-y-2 border-t border-border p-3 text-sm">
              {conferidas.map((l) => (
                <li key={`${l.chave}-${l.marca}`} className="flex flex-wrap items-center justify-between gap-x-3">
                  <span className="min-w-0 flex-1 basis-48 break-words">
                    {l.titulo}
                    <span className={`block ${texto2}`}>
                      {l.quem ? `${l.quem}, ` : ''}
                      {dataHoraNaLoja(l.em, DIA)}
                    </span>
                  </span>
                  <button type="button" className={LINK} disabled={ocupado} aria-label={`Conferir de novo: ${l.titulo}`} onClick={() => void marcar(l, false)}>
                    Conferir de novo
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {texto && <DialogoDoTexto mandar={texto} aoFechar={() => setTexto(null)} />}
    </Secao>
  );
}

/** O que cada aditivo mudou por cima do contrato: vale o último que falou do campo. */
function mudadosPeloAditivo(aditivos: readonly AditivoDoPapel[]): Map<string, { texto: string; aditivo: string }> {
  const m = new Map<string, { texto: string; aditivo: string }>();
  for (const a of aditivos) for (const x of a.mudou) m.set(x.chave, { texto: x.texto, aditivo: a.nome });
  return m;
}

/** Os campos do papel, cada um com o lugar: no PDF, ele abre o arquivo ali. O que a convenção diz da Escala vem à parte, só para ler. */
export function OQueOPapelDiz({ p, leitura, aoCorrigir }: { p: PapelDetalhe; leitura: PapelComFicha; aoCorrigir: (() => void) | null }) {
  const mudados = mudadosPeloAditivo(p.aditivos ?? []);
  const { arquivo } = p;
  const pdf = arquivo?.mime === 'application/pdf';
  const campos = leitura.ficha?.campos ?? [];
  const daEscala = campos.filter((c) => ehDaEscala(c.chave));
  const lista = (quais: CampoLido[]) => (
    <dl className="divide-y divide-border">
      {quais.map((c) => {
        const agora = mudados.get(c.chave);
        const onde = c.onde ?? (c.pagina ? `Página ${c.pagina}` : null);
        return (
          <div key={c.chave} className="py-2 first:pt-0">
            <dt className={`text-sm font-bold ${texto2}`}>{c.rotulo}</dt>
            <dd className="break-words text-base">
              {c.texto}
              {agora && (
                <span className="block text-sm">
                  Mudou para <b>{agora.texto}</b> ({agora.aditivo})
                </span>
              )}
              <span className={`flex flex-wrap items-center gap-x-3 text-sm ${texto2}`}>
                {c.origem === 'pessoa' && 'Preenchido à mão'}
                {c.pagina && pdf ? (
                  <button type="button" className={LINK} aria-label={`${c.rotulo}: abrir na ${onde!.toLowerCase()}`} onClick={() => void abrirArquivo(p.id, arquivo.nome, c.pagina)}>
                    {onde}
                  </button>
                ) : (
                  onde
                )}
              </span>
            </dd>
          </div>
        );
      })}
    </dl>
  );
  return (
    <Secao titulo="O que o papel diz">
      {daEscala.length < campos.length && lista(campos.filter((c) => !ehDaEscala(c.chave)))}
      {daEscala.length > 0 && (
        <div className="space-y-2 rounded-md border border-border p-3">
          <h4 className="font-display text-sm font-bold">O que muda na Escala</h4>
          <p className={`text-sm ${texto2}`}>Só para ler: a Escala não muda sozinha.</p>
          {lista(daEscala)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {arquivo && (
          <Button type="button" variant="outline" size="sm" onClick={() => void abrirArquivo(p.id, arquivo.nome)}>
            Abrir o arquivo
          </Button>
        )}
        {aoCorrigir && (
          <Button type="button" variant="outline" size="sm" onClick={aoCorrigir}>
            Corrigir os campos
          </Button>
        )}
      </div>
      {arquivo && (
        <p className={`break-words text-xs ${texto2}`}>
          {arquivo.nome} · {tamanhoDoArquivo(arquivo.bytes)}. A abertura fica anotada.
        </p>
      )}
    </Secao>
  );
}

/** A conta de luz, água ou gás: aqui ela só guarda o consumo. */
export function OPagamentoDaConta({ tipo }: { tipo: string }) {
  if (!ehContaDeConsumo(tipo)) return null;
  return (
    <Secao titulo="O pagamento">
      <OPagamento conta={null} />
    </Secao>
  );
}

/** Os aditivos moram dentro do contrato: o que cada um mudou, com o que valia antes. */
export function Aditivos({ aditivos, aoAbrirOutro, aoGuardar }: { aditivos: AditivoDoPapel[]; aoAbrirOutro: (id: string) => void; aoGuardar: (() => void) | null }) {
  if (!aditivos.length && !aoGuardar) return null;
  return (
    <Secao titulo="Aditivos">
      {aditivos.length > 0 ? (
        <ul className="space-y-3">
          {aditivos.map((a) => (
            <li key={a.id} className="space-y-1 rounded-md border border-border p-3 text-sm">
              <b className="block break-words">{a.nome}</b>
              {a.mudou.length ? (
                <ul className="space-y-1">
                  {a.mudou.map((m) => (
                    <li key={m.chave} className="break-words">
                      <span className={texto2}>{m.rotulo}:</span> {m.antes ? `${m.antes} → ` : ''}
                      <b>{m.texto}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className={texto2}>{a.pedeConferir ? 'Falta conferir este papel.' : 'Não mudou nenhum campo do contrato.'}</p>
              )}
              <Button type="button" variant="outline" size="sm" aria-label={`Abrir: ${a.nome}`} onClick={() => aoAbrirOutro(a.id)}>
                Abrir
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={`text-sm ${texto2}`}>Mudou o valor, o prazo ou uma cláusula? O aditivo fica aqui dentro, e as datas dele passam a valer.</p>
      )}
      {aoGuardar && (
        <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={aoGuardar}>
          Guardar um aditivo
        </Button>
      )}
    </Secao>
  );
}
