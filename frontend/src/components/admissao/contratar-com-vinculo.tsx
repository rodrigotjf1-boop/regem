'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import {
  apiAdmissao,
  itensDoErro,
  type ItemDaPrevia,
  type PreviaDaContratacao,
  type RespostaDoContratar,
  type VinculoDaAdmissao,
} from '@/lib/api-admissao';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { Button, buttonVariants } from '@/components/ui/button';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { dataLonga, motivoDoEnvio, primeiroNome, reaisDe, VINCULO_ROTULO, VINCULOS } from './textos';

// O "CONTRATAR" COM O VÍNCULO (frente 2 da contratação; protótipo `mockups/regem-contratacao-intermitente.html`, aba
// "Admissão", linhas 2231–2317). Só com o módulo "Contratação" ligado — desligado, a ficha usa o diálogo de sempre. O
// vínculo vem marcado pela decisão da pré-entrevista; no intermitente, a hora de dia e a de noite (a de noite sugerida pela
// mínima que o servidor devolve). A lista ✓/✕ é a que a PRÉVIA do servidor devolve a cada mudança: a tela não calcula nada
// (V74), e o "Contratar" confere tudo de novo no servidor (o 400 traz a lista dele, que substitui a da prévia).

type Props = {
  candidatoId: string;
  nome: string;
  /** A decisão da pré-entrevista, quando vale (o vínculo nasce marcado por ela). */
  decisao: VinculoDaAdmissao | null;
  aoFechar: () => void;
  /** Contratou: a ficha e a lista se releem. */
  aoContratado: () => void;
};

type Previa =
  | { tipo: 'lendo' }
  | { tipo: 'ok'; chave: string; dados: PreviaDaContratacao }
  | { tipo: 'aviso'; texto: string }
  | { tipo: 'erro'; texto: string };

const centavos = (v: string): number | undefined => (v === '' || Number.isNaN(Number(v)) ? undefined : Math.round(Number(v) * 100));

export function ContratarComVinculo({ candidatoId, nome, decisao, aoFechar, aoContratado }: Props) {
  const [vinculo, setVinculo] = useState<VinculoDaAdmissao>(decisao ?? 'intermitente');
  const [escolheu, setEscolheu] = useState(!!decisao);
  const [horaDia, setHoraDia] = useState('');
  const [horaNoite, setHoraNoite] = useState('');
  const [noiteMexida, setNoiteMexida] = useState(false);
  const [previa, setPrevia] = useState<Previa>({ tipo: 'lendo' });
  const [tentativa, setTentativa] = useState(0);
  const [recusa, setRecusa] = useState<{ texto: string; itens: ItemDaPrevia[] | null } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [feito, setFeito] = useState<{ res: RespostaDoContratar; hora: string } | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const inter = vinculo === 'intermitente';
  const dia = inter ? centavos(horaDia) : undefined;
  const noite = inter ? centavos(horaNoite) : undefined;
  const chave = `${vinculo}|${dia ?? ''}|${noite ?? ''}`;

  // A prévia a cada mudança (um respiro de 300 ms para não ler a cada dígito). Só a leitura mais nova vale (V64).
  useEffect(() => {
    if (feito) return;
    setPrevia({ tipo: 'lendo' });
    const t = window.setTimeout(() => {
      void ler(
        () => apiAdmissao.previa({ candidatoId, vinculo, ...(inter ? { horaDiaCentavos: dia, horaNoiteCentavos: noite } : {}) }),
        (dados) => {
          setPrevia({ tipo: 'ok', chave, dados });
          // O vínculo sugerido pela decisão, enquanto a pessoa não escolheu outro.
          if (!escolheu && dados.vinculoSugerido && dados.vinculoSugerido !== vinculo) {
            setEscolheu(true);
            setVinculo(dados.vinculoSugerido);
          }
          // A hora da noite sugerida pela mínima (a de dia com 20% a mais), enquanto a pessoa não mexeu nela.
          if (inter && !noiteMexida && dados.horaNoiteMinimaCentavos != null) {
            const sugerida = (dados.horaNoiteMinimaCentavos / 100).toFixed(2);
            if (sugerida !== horaNoite) setHoraNoite(sugerida);
          }
        },
        (e) => {
          if (e instanceof ApiError && (e.status === 400 || e.status === 403 || e.status === 404 || e.status === 409)) setPrevia({ tipo: 'aviso', texto: e.message });
          else setPrevia({ tipo: 'erro', texto: e instanceof Error ? e.message : '' });
        },
      );
    }, 300);
    return () => window.clearTimeout(t);
    // `horaNoite`, `escolheu` e `noiteMexida` entram pela `chave` ou só ajustam a resposta: não disparam outra leitura.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, candidatoId, tentativa, feito]);

  const dados = previa.tipo === 'ok' && previa.chave === chave ? previa.dados : null;
  const itens = recusa?.itens ?? dados?.itens ?? [];
  const tudoCerto = !!dados && dados.itens.length > 0 && dados.itens.every((i) => i.ok) && (!inter || (dia != null && dia > 0 && noite != null && noite > 0));
  const quem = primeiroNome(dados?.candidato.nome || nome);

  async function contratar() {
    setEnviando(true);
    setRecusa(null);
    try {
      const res = await apiAdmissao.contratar(candidatoId, { vinculo, ...(inter ? { horaDiaCentavos: dia, horaNoiteCentavos: noite } : {}) });
      setFeito({ res, hora: dataHoraNaLoja(new Date(), { hour: '2-digit', minute: '2-digit' }) });
      toast.success(`${nome} entrou em Admissões.`);
      aoContratado();
    } catch (e) {
      const lista = itensDoErro(e);
      setRecusa({ texto: e instanceof Error ? e.message : 'Não deu para contratar. Tente de novo.', itens: lista });
      toast.error(e instanceof Error ? e.message : 'Não deu para contratar. Tente de novo.');
    } finally {
      setEnviando(false);
    }
  }

  if (feito) {
    const { res } = feito;
    const saiu = res.link.resultado === 'enviado';
    // O duplo toque (a 1ª vez já tinha contratado) e o envio que outra ação já tinha pego voltam sem o resultado do envio:
    // esta resposta não mandou link nenhum — a situação do link é a da gaveta.
    const semEnvio = res.repetido === true || res.link.resultado === null;
    return (
      <Dialogo
        titulo={`Contratar ${nome}?`}
        aoFechar={aoFechar}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            <Link href="/contratacao" className={buttonVariants()}>
              Ver a lista de admissões
            </Link>
          </>
        }
      >
        <div className="space-y-3 text-sm" role="status">
          <div className="rounded-md border-l-4 border-ok bg-ok/10 px-3 py-2">
            <b className="block">{res.repetido ? `${nome} já estava em Admissões` : `${nome} entrou em Admissões`}</b>
            {semEnvio
              ? `A lista do que falta e a situação do link estão na gaveta, em Admissões${res.link.venceEm ? `; o link seguro vale até ${dataLonga(res.link.venceEm)}` : ''}. Se ${quem} não recebeu, mande um link novo por lá.`
              : saiu
                ? `O link seguro foi ao WhatsApp de ${quem} às ${feito.hora} e vale até ${dataLonga(res.link.venceEm)}. A lista do que falta já está na gaveta, em Admissões.`
                : `A lista do que falta já está na gaveta, em Admissões. O link seguro vale até ${dataLonga(res.link.venceEm)}.`}
          </div>
          {!saiu && !semEnvio && (
            <div className="space-y-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
              <p className="m-0">{motivoDoEnvio(res.link.resultado, quem)}</p>
              {res.link.waMe && (
                <Button type="button" variant="outline" size="sm" onClick={() => window.open(res.link.waMe as string, '_blank', 'noopener,noreferrer')}>
                  Mandar pelo meu WhatsApp
                </Button>
              )}
            </div>
          )}
        </div>
      </Dialogo>
    );
  }

  return (
    <Dialogo
      titulo={`Contratar ${nome}?`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      largura="md"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Cancelar
          </Button>
          <Button type="button" disabled={enviando || !tudoCerto} onClick={() => void contratar()}>
            {enviando ? 'Contratando…' : 'Contratar e mandar o link'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {dados && (
          <p className="m-0">
            {dados.candidato.funcao ? `${dados.candidato.funcao}. ` : ''}
            {dados.candidato.decisao && VINCULO_ROTULO[dados.candidato.decisao as VinculoDaAdmissao] ? (
              <>
                A decisão da pré-entrevista foi <b>{VINCULO_ROTULO[dados.candidato.decisao as VinculoDaAdmissao]}</b>, e o vínculo já vem marcado por ela.
              </>
            ) : (
              'Escolha o vínculo.'
            )}
          </p>
        )}

        <fieldset className="space-y-2">
          <legend className="mb-1 font-bold">Vínculo</legend>
          {VINCULOS.map((o) => {
            const id = `contratar-vinculo-${o.v}`;
            return (
              <label
                key={o.v}
                htmlFor={id}
                className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${vinculo === o.v ? 'border-primary bg-primary/10' : 'border-border'}`}
              >
                <input
                  id={id}
                  type="radio"
                  name="contratar-vinculo"
                  className="mt-1 h-4 w-4 flex-none"
                  checked={vinculo === o.v}
                  onChange={() => {
                    setEscolheu(true);
                    setRecusa(null);
                    setVinculo(o.v);
                  }}
                />
                <span className="min-w-0">
                  <b className="block">{o.rotulo}</b>
                  <span className={texto2}>{o.texto}</span>
                </span>
              </label>
            );
          })}
          <p className={`m-0 text-xs ${texto2}`}>
            Não há mais &quot;Diarista&quot;: para a contabilidade da loja, a empresa não pode contratar diarista. E quem já é CLT na empresa não vira intermitente (CI-2).
          </p>
        </fieldset>

        {inter && (
          <div className="space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="contratar-hora-dia">Hora de dia</Label>
                <InputMoeda
                  id="contratar-hora-dia"
                  value={horaDia}
                  onChange={(v) => {
                    setRecusa(null);
                    setHoraDia(v);
                  }}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="contratar-hora-noite">Hora de noite (22h às 5h)</Label>
                <InputMoeda
                  id="contratar-hora-noite"
                  value={horaNoite}
                  onChange={(v) => {
                    setRecusa(null);
                    setNoiteMexida(true);
                    setHoraNoite(v);
                  }}
                />
              </div>
            </div>
            <p className={`m-0 text-xs ${texto2}`}>
              O contrato traz o valor da hora (CI-1). A de noite é a de dia com pelo menos 20% a mais, e cada hora da noite tem 52 min 30 s (CLT, art. 73).
              {dados?.horaNoiteMinimaCentavos != null ? ` Com a hora de dia de agora, a de noite é de pelo menos ${reaisDe(dados.horaNoiteMinimaCentavos)}.` : ''}
            </p>
          </div>
        )}

        {vinculo === 'clt_12x36' && (
          <div className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
            <b className="block">A 12x36 pede convenção ou acordo coletivo</b>
            Sem uma convenção ou um acordo coletivo que preveja a 12x36, o Regem não deixa contratar nela (CI-7). A convenção ou o acordo se cadastra em
            Pessoas › Contratação › Ajustes › Convenção ou acordo coletivo.
          </div>
        )}

        {/* A conferência que a prévia do servidor devolve (V74). */}
        <div aria-live="polite" className="space-y-2">
          {previa.tipo === 'lendo' && !recusa && <p className={`m-0 ${texto2}`}>Conferindo…</p>}
          {previa.tipo === 'aviso' && !recusa && (
            <p role="alert" className="m-0 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2">
              {previa.texto}
            </p>
          )}
          {previa.tipo === 'erro' && !recusa && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
              <span className="min-w-0 flex-1 basis-56">Não deu para conferir agora. Confira a internet e tente de novo.</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setTentativa((n) => n + 1)}>
                Tentar de novo
              </Button>
            </div>
          )}
          {recusa && (
            <p role="alert" className="m-0 rounded-md border-l-4 border-destructive bg-destructive/10 px-3 py-2">
              {recusa.texto}
            </p>
          )}
          {(recusa?.itens || (dados && previa.tipo === 'ok')) && itens.length > 0 && (
            <ul className="m-0 list-none space-y-1.5 p-0">
              {itens.map((i) => (
                <li key={i.codigo} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className={`grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-bold ${i.ok ? 'bg-ok/15' : 'bg-destructive/15'}`}
                  >
                    {i.ok ? '✓' : '✕'}
                  </span>
                  <span className="min-w-0">
                    <span className="sr-only">{i.ok ? 'Confere: ' : 'Não confere: '}</span>
                    <b>{i.titulo}</b> {i.detalhe ? <span className={texto2}>{i.detalhe}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {vinculo !== 'intermitente' && dados?.vaga && (
          <p className="m-0">
            Vaga CLT {dados.vaga.escala}
            {dados.vaga.salarioMesCentavos != null ? `: ${reaisDe(dados.vaga.salarioMesCentavos)} por mês` : ''}
            {dados.vaga.entrada && dados.vaga.saida ? `, das ${dados.vaga.entrada.slice(0, 5)} às ${dados.vaga.saida.slice(0, 5)}` : ''}.
          </p>
        )}
        {vinculo === 'clt_12x36' && <p className={`m-0 text-xs ${texto2}`}>O salário do mês, em número, e a escala vêm da vaga CLT aberta pela Escala.</p>}
        {vinculo === 'clt_5x2' && <p className={`m-0 text-xs ${texto2}`}>O salário do mês, em número, vem da vaga CLT aberta pela Escala.</p>}

        <p className="m-0">
          Ao contratar, {quem} entra em Pessoas › Contratação › Admissões, e o Regem manda ao WhatsApp {inter ? 'o link seguro para os dados, o documento com foto e a chave Pix' : 'o link seguro para os dados e o documento com foto'}. O CPF (o cadastro de pessoa física) e os documentos nunca passam pelo chat.
        </p>
      </div>
    </Dialogo>
  );
}
