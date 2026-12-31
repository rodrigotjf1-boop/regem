'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Carregando } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { handleApiError, type ApiError } from '@/lib/api';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { perguntaA, TEXTO_DO_RECADO, textoServe, type RecadoNaTela } from '@/lib/curso-e-recados';
import { digitouEnviar } from '@/lib/envio-ao-fornecedor';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';

// OS RECADOS A UM COLEGA. A lista da noite e as cobranças para conferir o Regem escreve, e só saem depois de a pessoa ler e digitar "enviar" e o
// número. A pergunta e o aviso do curso, a pessoa escreve. Quem recebe lê em Tarefas: nada sai do Regem.

export interface Colega {
  id: string;
  nome: string;
  /** A função, ou se está na escala da noite. */
  apoio: string;
}
type Saida = { voltarPara: string; aoFechar: () => void; aoErro: (e: ApiError) => boolean };

function EscolherQuem({ id, equipe, valor, aoMudar }: { id: string; equipe: readonly Colega[]; valor: string; aoMudar: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Para quem</Label>
      <Select id={id} value={valor} onChange={(e) => aoMudar(e.target.value)} data-foco-inicial>
        <option value="">Escolha a pessoa</option>
        {equipe.map((p) => (
          <option key={p.id} value={p.id}>
            {p.apoio ? `${p.nome}, ${p.apoio}` : p.nome}
          </option>
        ))}
      </Select>
    </div>
  );
}

type Lido = { tipo: 'nada' } | { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronto'; r: RecadoNaTela };

export function MandarOQueORegemEscreve({
  titulo,
  tipo,
  lojaId,
  noiteId,
  equipe,
  depois,
  voltarPara,
  aoFechar,
  aoMandar,
  aoErro,
}: Saida & {
  titulo: string;
  tipo: 'lista' | 'cobrancas';
  lojaId: string;
  noiteId: string | null;
  equipe: readonly Colega[];
  /** O que acontece com o recado depois de sair. */
  depois?: string;
  aoMandar: () => void;
}) {
  const id = useId();
  const envio = useEnvio();
  const [pessoa, setPessoa] = useState('');
  const [lido, setLido] = useState<Lido>({ tipo: 'nada' });
  const [digitou, setDigitou] = useState('');
  const [mudou, setMudou] = useState('');
  const ler = useRef(soAMaisNova()).current;
  /** Uma tentativa por pessoa escolhida: pedir de novo o mesmo texto não gasta outro número. */
  const tentativas = useRef(new Map<string, string>()).current;
  useEffect(() => () => ler.invalidar(), [ler]);

  const preparar = (para: string) => {
    setDigitou('');
    setMudou('');
    envio.setErro('');
    if (!para) {
      ler.invalidar();
      return setLido({ tipo: 'nada' });
    }
    if (!tentativas.has(para)) tentativas.set(para, uuid());
    setLido({ tipo: 'lendo' });
    void ler(
      () => apiSalao.prepararRecado({ lojaId, id: tentativas.get(para)!, tipo, noiteId, paraId: para }),
      (r) => setLido({ tipo: 'pronto', r }),
      (e) => setLido({ tipo: 'erro', msg: handleApiError(e, 'Não consegui escrever o recado agora.') }),
    );
  };
  const r = lido.tipo === 'pronto' ? lido.r : null;
  const pronto = !!r && digitouEnviar(digitou, r.frase);
  const enviar = () => {
    if (!r || !pronto) return;
    const corpo = { lojaId, escrito: digitou };
    void envio.mandar(
      { id: r.id, ...corpo },
      () => apiSalao.enviarRecado(r.id, corpo),
      (foi) => {
        toast.success(`Mandada a ${foi.para.nome}.${depois ? ` ${depois}` : ''}`, 8000);
        aoMandar();
      },
      (e) => {
        const novo = e.code === 'MUDOU' ? doErro<{ recado: RecadoNaTela }>(e).recado : undefined;
        if (!novo) return aoErro(e);
        setLido({ tipo: 'pronto', r: novo });
        setDigitou('');
        setMudou(handleApiError(e));
        return true;
      },
    );
  };

  return (
    <QuadroDoEnvio titulo={titulo} confirmar="Mandar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <EscolherQuem
        id={`${id}-quem`}
        equipe={equipe}
        valor={pessoa}
        aoMudar={(v) => {
          setPessoa(v);
          preparar(v);
        }}
      />
      {lido.tipo === 'nada' && <Dica>Escolha a pessoa, e o texto aparece aqui para você ler antes de mandar.</Dica>}
      {lido.tipo === 'lendo' && <Carregando texto="Escrevendo o recado" linhas={3} />}
      {lido.tipo === 'erro' && <Falhou msg={lido.msg} tentar={() => preparar(pessoa)} />}
      {r && (
        <>
          {mudou && (
            <p role="alert" className="break-words rounded-md bg-warn/15 px-3 py-2 font-semibold">
              {mudou}
            </p>
          )}
          <div className="whitespace-pre-line break-words rounded-md border border-border bg-secondary p-3" data-recado>
            {r.texto}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-frase`} className="block break-words">
              Para mandar, digite <b className="whitespace-nowrap font-mono">{r.frase}</b>
            </Label>
            <Input
              id={`${id}-frase`}
              className="max-w-64"
              value={digitou}
              maxLength={40}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => setDigitou(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') enviar();
              }}
            />
          </div>
          <Dica>{r.para.nome} lê em Tarefas, no Regem. Não custa nada.</Dica>
        </>
      )}
    </QuadroDoEnvio>
  );
}

/** A pergunta de uma cobrança e o aviso do curso: a pessoa muda o texto antes de mandar. */
export function EscreverRecado({
  titulo,
  equipe,
  textoPronto,
  dica,
  feito,
  mandar,
  voltarPara,
  aoFechar,
  aoMandar,
  aoErro,
}: Saida & {
  titulo: string;
  /** Nula: já se sabe para quem é. */
  equipe: readonly Colega[] | null;
  textoPronto: string;
  dica: string;
  feito: (nome: string) => string;
  mandar: (corpo: { id: string; paraId: string; texto: string }) => Promise<RecadoNaTela>;
  aoMandar: () => void;
}) {
  const id = useId();
  const envio = useEnvio();
  const [pessoa, setPessoa] = useState('');
  const [texto, setTexto] = useState(textoPronto);
  const nomeDe = (p: string): string => equipe?.find((x) => x.id === p)?.nome ?? '';
  // O nome de quem recebe abre a pergunta. Trocou a pessoa, troca o nome, e o que foi escrito depois dele fica.
  const escolher = (nova: string) => {
    const antes = nomeDe(pessoa);
    setTexto((t) => {
      const semNome = antes && t.startsWith(`${antes}, `) ? t.slice(antes.length + 2) : t;
      return nova ? perguntaA(nomeDe(nova), semNome) : semNome;
    });
    setPessoa(nova);
  };
  const pronto = textoServe(texto) && (!equipe || !!pessoa);
  const enviar = () => {
    if (!pronto) return;
    const corpo = { paraId: pessoa, texto: texto.trim() };
    void envio.mandar(
      corpo,
      (chave) => mandar({ ...corpo, id: chave }),
      (r) => {
        toast.success(feito(r.para.nome), 8000);
        aoMandar();
      },
      aoErro,
    );
  };
  return (
    <QuadroDoEnvio titulo={titulo} confirmar="Mandar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      {equipe && <EscolherQuem id={`${id}-quem`} equipe={equipe} valor={pessoa} aoMudar={escolher} />}
      <div className="space-y-1">
        <Label htmlFor={`${id}-texto`}>Pode mudar antes de mandar</Label>
        <textarea
          id={`${id}-texto`}
          rows={5}
          maxLength={TEXTO_DO_RECADO.maximo}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          className={AREA_DE_TEXTO}
          {...(equipe ? {} : { 'data-foco-inicial': true })}
        />
      </div>
      <Dica>{dica}</Dica>
    </QuadroDoEnvio>
  );
}
