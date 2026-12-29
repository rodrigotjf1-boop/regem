'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { Carregando } from '@/components/manutencao/pecas';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import {
  corpoDoEnvio, depoisDaRecusa, digitouEnviar, enviosDaRecusa, escritosQueValem, TEXTO_MAXIMO, textoIgual, TOM_DO_ENVIO,
  type CorpoDoEnvio, type EnvioNaTela, type MensagemNaTela,
} from '@/lib/envio-ao-fornecedor';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import type { EmpresaNaTela, PreviaDoOrcamento, TelaDoOrcamento } from '@/lib/manutencao-nuvem';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';

// MANDAR O PEDIDO DE ORÇAMENTO (MT-6): a mesma escada das compras (CF-7 a CF-9), pela porta da manutenção. A pessoa vê para quem vai e a
// mensagem, digita "enviar" e o número, e, para contato novo ou mais de uma empresa, põe também o PIN de aprovação. A mesma mensagem nunca sai
// duas vezes: cada toque tem uma `tentativa`, e enquanto não se sabe se foi repete-se o MESMO corpo.

/** A porta ainda está mandando, ou a resposta se perdeu: pergunta de novo a cada 2,5 s, por uns 15 segundos. Depois, a pessoa pergunta. */
const PAUSA_MS = 2_500;
const VEZES = 6;
const pausa = () => new Promise<void>((ok) => setTimeout(ok, PAUSA_MS));

type Recado = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
type Momento = 'lendo' | 'erro' | 'conferir' | 'mandando' | 'duvida' | 'feito';
type ParaMandar = Pick<EmpresaNaTela, 'id' | 'fornecedorId' | 'nome'>;

function useMandar(orcamentoId: string, quem: readonly ParaMandar[], aoTerminar: () => void) {
  // O diálogo nasce para estas empresas e morre com elas: a gaveta de trás relê enquanto ele está aberto.
  const empresas = useRef(quem).current;
  const terminar = useRef(aoTerminar);
  terminar.current = aoTerminar;
  const [momento, setMomento] = useState<Momento>('lendo');
  const [previa, setPrevia] = useState<PreviaDoOrcamento | null>(null);
  /** Quem não tem por onde receber fica de fora, e as outras vão. */
  const [fora, setFora] = useState<MensagemNaTela[]>([]);
  const [erro, setErro] = useState('');
  const [recado, setRecado] = useState<Recado | null>(null);
  const [escritos, setEscritos] = useState<Record<string, string>>({});
  const [digitou, setDigitou] = useState('');
  const [feito, setFeito] = useState<{ envios: EnvioNaTela[]; avisos: string[]; jaFoi: boolean } | null>(null);
  const mexeu = useRef(false);
  const vivo = useRef(true);
  const guardado = useRef<CorpoDoEnvio | null>(null);
  const daPrevia = useRef<PreviaDoOrcamento | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const pin = usePin(api.pin);

  const lerPrevia = useCallback(
    (r: Recado | null = null) => {
      setMomento('lendo');
      setRecado(r);
      setDigitou('');
      void ler(
        async () => {
          const p = await api.previa(orcamentoId, empresas.map((e) => e.id));
          const semCanal = p.mensagens.filter((m) => !m.canal);
          if (!semCanal.length || semCanal.length === p.mensagens.length) return { p, semCanal: [] as MensagemNaTela[] };
          const vao = empresas.filter((e) => !semCanal.some((m) => m.fornecedor.id === e.fornecedorId));
          return { p: await api.previa(orcamentoId, vao.map((e) => e.id)), semCanal };
        },
        ({ p, semCanal }) => {
          setEscritos((e) => escritosQueValem(e, daPrevia.current, p));
          daPrevia.current = p;
          setPrevia(p);
          setFora(semCanal);
          setMomento('conferir');
        },
        (e) => {
          setErro(handleApiError(e, 'Não consegui preparar a mensagem agora.'));
          setMomento('erro');
        },
      );
    },
    [orcamentoId, empresas, ler],
  );
  useEffect(() => {
    vivo.current = true;
    lerPrevia();
    return () => {
      vivo.current = false;
      ler.invalidar();
    };
  }, [lerPrevia, ler]);

  const recusado = (e: unknown) => {
    guardado.current = null;
    if (pin.tratarErro(e)) return setMomento('conferir');
    const recusa = e instanceof ApiError ? e : null;
    const titulo = handleApiError(e, 'Não deu certo agora.');
    switch (depoisDaRecusa(recusa?.status ?? 0, recusa?.code)) {
      case 'ja_foi':
        setFeito({ envios: enviosDaRecusa(recusa?.details), avisos: [], jaFoi: true });
        return setMomento('feito');
      case 'reler':
        return lerPrevia({ tom: 'aviso', titulo });
      default:
        setRecado({ tom: 'critico', titulo, texto: 'Nada foi mandado.' });
        setMomento('conferir');
    }
  };

  const enviar = async (corpo: CorpoDoEnvio, naDuvida: boolean) => {
    setMomento('mandando');
    setRecado(null);
    mexeu.current = true;
    let duvida = naDuvida;
    for (let vez = 1; ; vez++) {
      try {
        const r = await api.mandar(orcamentoId, corpo);
        if (!vivo.current) return;
        if (!r.envios.some((e) => e.situacao === 'mandando')) {
          guardado.current = null;
          if (!r.avisos.length && r.envios.every((e) => e.situacao === 'mandado')) return terminar.current();
          setFeito({ envios: r.envios, avisos: r.avisos, jaFoi: false });
          return setMomento('feito');
        }
      } catch (e) {
        if (!vivo.current) return;
        // O 429 não chegou a mandar nada; mas, depois de uma resposta perdida, a primeira pode ter ido.
        const naoChegou = e instanceof ApiError && e.status === 429;
        if (!semResposta(e) && !(naoChegou && duvida)) return recusado(e);
      }
      duvida = true;
      if (vez >= VEZES) return setMomento('duvida');
      await pausa();
      if (!vivo.current) return;
    }
  };

  const semCanalNenhum = !!previa && previa.mensagens.every((m) => !m.canal);
  const vazio = !!previa && previa.mensagens.some((m) => !(escritos[m.rascunhoId] ?? m.texto).trim());
  const podeMandar = momento === 'conferir' && !!previa && !semCanalNenhum && !vazio && digitouEnviar(digitou, previa.frase) && (!previa.pin || (pin.completo && !pin.travado));

  return {
    momento,
    previa,
    fora,
    erro,
    recado,
    digitou,
    setDigitou,
    feito,
    pin,
    semCanalNenhum,
    podeMandar,
    lerPrevia,
    mexeu: () => mexeu.current,
    textoDe: (m: MensagemNaTela) => escritos[m.rascunhoId] ?? m.texto,
    /** Na caixa que vale para todas, o que a pessoa escreve vai a cada uma. */
    escrever: (ids: readonly string[], texto: string) => setEscritos((e) => ({ ...e, ...Object.fromEntries(ids.map((id) => [id, texto.slice(0, TEXTO_MAXIMO)])) })),
    mandar: () => {
      if (!podeMandar || !previa) return;
      const corpo = corpoDoEnvio(previa, { itens: [], digitou, escritos, tentativa: uuid(), pin: previa.pin ? pin.pin : '' });
      guardado.current = corpo;
      pin.setPin('');
      pin.setAviso('');
      void enviar(corpo, false);
    },
    conferirDeNovo: () => {
      if (guardado.current) void enviar(guardado.current, true);
    },
  };
}
type Mandando = ReturnType<typeof useMandar>;

export function MandarOrcamento({ d, empresas, aoMudar, aoFechar }: { d: Pick<TelaDoOrcamento, 'id'>; empresas: readonly ParaMandar[]; aoMudar: () => void; aoFechar: () => void }) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const fechar = () => {
    if (m.mexeu()) aoMudar();
    aoFechar();
  };
  const m = useMandar(d.id, empresas, () => {
    toast.success('Mandado. Mostro as respostas lado a lado.', 9_000);
    fechar();
  });
  const { momento, previa: p, pin, recado } = m;

  // O botão que a pessoa tocou some a cada passo: o foco vai para o que apareceu no lugar.
  const antes = useRef(momento);
  useEffect(() => {
    const mudou = antes.current !== momento;
    antes.current = momento;
    if (momento === 'lendo' || (momento === 'conferir' && !recado && !(mudou && pin.aviso))) return;
    document.getElementById(`${base}-${momento !== 'conferir' ? 'andamento' : recado ? 'recado' : 'pin'}`)?.focus();
    // Só na mudança de passo e no recado novo: o PIN digitado não pode puxar o cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momento, recado, base]);

  const conferindo = momento === 'conferir' && !!p;
  const mandavel = conferindo && !m.semCanalNenhum;
  let acao: React.ReactNode = null;
  if (mandavel && p.pin && pin.semPin)
    acao = (
      <Button type="button" className={BOTAO_DO_PE} onClick={() => pin.setCriando(true)}>
        Criar o PIN de aprovação
      </Button>
    );
  else if (mandavel)
    acao = (
      <Button type="button" className={BOTAO_DO_PE} disabled={!m.podeMandar} onClick={m.mandar}>
        Mandar
      </Button>
    );
  else if (momento === 'mandando')
    acao = (
      <Button type="button" className={BOTAO_DO_PE} disabled>
        Mandando…
      </Button>
    );
  else if (momento === 'duvida')
    acao = (
      <Button type="button" className={BOTAO_DO_PE} onClick={m.conferirDeNovo}>
        Conferir de novo
      </Button>
    );
  const quem = conferindo ? (p.mensagens.length === 1 ? p.mensagens[0].fornecedor.nome : `${p.mensagens.length} empresas`) : '';

  return (
    <>
      <Dialogo
        titulo={quem ? `Pedir orçamento para ${quem}?` : 'Pedir orçamento'}
        aoFechar={fechar}
        fecharNoFundo={false}
        rodape={
          <>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={fechar}>
              {acao && momento === 'conferir' ? 'Voltar' : 'Fechar'}
            </Button>
            {acao}
          </>
        }
      >
        <div className="space-y-4 text-sm" data-mandar={momento}>
          {(momento === 'lendo' || momento === 'conferir') && recado && <Faixa id={id('recado')} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
          {momento === 'lendo' && <Carregando texto="Preparando a mensagem…" linhas={3} />}
          {momento === 'erro' && (
            <Faixa id={id('andamento')} tom="critico" alerta titulo={m.erro} texto="Nada foi mandado.">
              <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={() => m.lerPrevia()}>
                Tentar de novo
              </Button>
            </Faixa>
          )}
          {conferindo && <Conferir p={p} m={m} id={id} />}
          {momento === 'mandando' && <Faixa id={id('andamento')} tom="info" titulo="Mandando…" texto="Se você fechar agora, a mensagem continua saindo, e a situação aparece na lista dos orçamentos." />}
          {momento === 'duvida' && (
            <Faixa id={id('andamento')} tom="aviso" alerta titulo="Ainda não sei se foi." texto="A resposta do envio não chegou. Nada sai de novo sozinho: confira de novo em instantes, ou fale com a empresa." />
          )}
          {momento === 'feito' && m.feito && (
            <div id={id('andamento')} tabIndex={-1} className="space-y-3 outline-none">
              {m.feito.jaFoi && <Faixa tom="info" titulo="Já tinha sido mandado. Nada saiu de novo." />}
              {m.feito.avisos.map((a) => (
                <Faixa key={a} tom="aviso" titulo={a} />
              ))}
              {m.feito.envios.map((e) => (
                <Faixa key={e.id} tom={TOM_DO_ENVIO[e.situacao]} titulo={`${e.para}: ${e.selo.charAt(0).toLowerCase()}${e.selo.slice(1)}`} texto={e.frase ?? undefined} />
              ))}
              <p className={`break-words ${texto2}`}>Cada empresa fica na lista dos orçamentos, com o que falta fazer.</p>
            </div>
          )}
        </div>
      </Dialogo>
      {pin.criando && (
        <GavetaDoPinDeAprovacao
          jaTem={false}
          aoFechar={() => pin.setCriando(false)}
          aoSalvar={() => {
            pin.setCriando(false);
            pin.abrir();
          }}
        />
      )}
    </>
  );
}

/** Para quem vai, a mensagem inteira, que dá para mudar, e a frase que a pessoa digita. */
function Conferir({ p, m, id }: { p: PreviaDoOrcamento; m: Mandando; id: (parte: string) => string }) {
  const { pin } = m;
  const caixas = textoIgual(p.mensagens) ? [p.mensagens] : p.mensagens.map((x) => [x]);
  return (
    <>
      {m.fora.map((x) => (
        <Faixa key={x.rascunhoId} tom="aviso" titulo={`Não vai para ${x.fornecedor.nome}.`} texto={x.impede.join(' ')} />
      ))}
      {m.semCanalNenhum ? (
        <Faixa tom="critico" titulo="Não dá para mandar pelo Regem.">
          {p.mensagens.map((x) => (
            <span key={x.rascunhoId} className="block break-words">
              {p.mensagens.length > 1 ? `${x.fornecedor.nome}: ` : ''}
              {x.impede.join(' ')}
            </span>
          ))}
          <span className="mt-1 block break-words">Copie o texto abaixo e mande por fora. Depois, anote o preço que ela responder.</span>
        </Faixa>
      ) : (
        <Pares>
          <Par rotulo="Vai para">
            {p.mensagens.map((x) => (
              <span key={x.rascunhoId} className="block break-words">
                <b>{x.fornecedor.nome}</b>
                {x.quem && `, ${x.quem}`}
                {x.onde && <span className={`block break-words text-xs ${texto2}`}>{x.onde}</span>}
              </span>
            ))}
          </Par>
        </Pares>
      )}
      {caixas.map((caixa) => {
        const [x] = caixa;
        const campo = id(`texto-${x.rascunhoId}`);
        return (
          <div key={x.rascunhoId} className="space-y-1.5">
            <Label htmlFor={campo}>{caixa.length > 1 ? `A mensagem, igual para as ${caixa.length}` : caixas.length > 1 ? `A mensagem para ${x.fornecedor.nome}` : 'A mensagem'}</Label>
            <textarea id={campo} rows={8} className={AREA_DE_TEXTO} readOnly={m.semCanalNenhum} value={m.textoDe(x)} onChange={(e) => m.escrever(caixa.map((c) => c.rascunhoId), e.target.value)} />
            {caixa.some((c) => c.emPdf) && <p className={`break-words text-xs ${texto2}`}>Pelo WhatsApp, este texto vai em um PDF, com um aviso curto antes.</p>}
          </div>
        );
      })}
      {!m.semCanalNenhum && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={id('frase')} className="block break-words">
              Para mandar, digite <b className="whitespace-nowrap font-mono">{p.frase}</b>
            </Label>
            <Input
              id={id('frase')}
              value={m.digitou}
              maxLength={60}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => m.setDigitou(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') m.mandar();
              }}
            />
          </div>
          {p.pin && (
            <>
              {p.avisosDoPin.map((a) => (
                <Faixa key={a} tom="aviso" titulo={a} />
              ))}
              <BlocoDoPin p={pin} id={id('pin')} oQue="Este envio" aoConfirmar={m.mandar} />
            </>
          )}
        </>
      )}
    </>
  );
}
