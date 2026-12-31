'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { semResposta } from '@/lib/api-conferencia-fiscal';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { TEXTO_DO_RECADO, type PreviaDoRecado, type QualRecado, type RecadoNaTela } from '@/lib/contratos-da-loja';
import { corpoDoEnvio, depoisDaRecusa, digitouEnviar, enviosDaRecusa, escritosQueValem, TOM_DO_ENVIO, type CorpoDoEnvio, type EnvioNaTela } from '@/lib/envio-ao-fornecedor';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { copiar } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { Carregando } from '@/components/manutencao/pecas';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';

// O RECADO DE UM CONTRATO (CX-13): a mesma escada das compras, pela porta dos contratos. O Regem escreve, a pessoa lê, muda se quiser e digita "enviar 1"; no contato novo e na
// carta de saída, põe também o PIN de aprovação. O contato é o do cadastro. Sem contato, ou com o envio desligado, o texto está aqui para copiar. A mesma mensagem nunca sai
// duas vezes: cada toque tem uma `tentativa`, e enquanto não se sabe se foi repete-se o MESMO corpo.

/** A porta ainda está mandando, ou a resposta se perdeu: pergunta de novo a cada 2,5 s, por uns 15 segundos. Depois, a pessoa pergunta. */
const PAUSA_MS = 2_500;
const VEZES = 6;
const pausa = () => new Promise<void>((ok) => setTimeout(ok, PAUSA_MS));

type Alerta = { tom: 'aviso' | 'critico'; titulo: string; texto?: string };
type Momento = 'lendo' | 'erro' | 'conferir' | 'mandando' | 'duvida' | 'feito';
interface Feito { envios: EnvioNaTela[]; avisos: string[]; jaFoi: boolean; depois: string | null }

function useMandar(buscar: () => Promise<RecadoNaTela>, aoTerminar: (depois: string | null) => void) {
  const pedir = useRef(buscar);
  pedir.current = buscar;
  const terminar = useRef(aoTerminar);
  terminar.current = aoTerminar;
  const [momento, setMomento] = useState<Momento>('lendo');
  const [recado, setRecado] = useState<RecadoNaTela | null>(null);
  const [erro, setErro] = useState('');
  const [alerta, setAlerta] = useState<Alerta | null>(null);
  const [escritos, setEscritos] = useState<Record<string, string>>({});
  /** O que a pessoa mudou no texto que só se copia. */
  const [paraCopiar, setParaCopiar] = useState<string | null>(null);
  const [digitou, setDigitou] = useState('');
  const [feito, setFeito] = useState<Feito | null>(null);
  const mexeu = useRef(false);
  const vivo = useRef(true);
  const guardado = useRef<CorpoDoEnvio | null>(null);
  const daPrevia = useRef<PreviaDoRecado | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const pin = usePin(apiContratos.pin);

  const lerORecado = useCallback(
    (a: Alerta | null = null) => {
      setMomento('lendo');
      setAlerta(a);
      setDigitou('');
      void ler(
        () => pedir.current(),
        (r) => {
          const agora = r.previa;
          if (agora) setEscritos((e) => escritosQueValem(e, daPrevia.current, agora));
          daPrevia.current = agora;
          setRecado(r);
          setMomento('conferir');
        },
        (e) => {
          setErro(handleApiError(e, 'Não consegui escrever o recado agora.'));
          setMomento('erro');
        },
      );
    },
    [ler],
  );
  useEffect(() => {
    vivo.current = true;
    lerORecado();
    return () => {
      vivo.current = false;
      ler.invalidar();
    };
  }, [lerORecado, ler]);

  const recusado = (e: unknown) => {
    guardado.current = null;
    if (pin.tratarErro(e)) return setMomento('conferir');
    const recusa = e instanceof ApiError ? e : null;
    const titulo = handleApiError(e, 'Não deu certo agora.');
    switch (depoisDaRecusa(recusa?.status ?? 0, recusa?.code)) {
      case 'ja_foi':
        setFeito({ envios: enviosDaRecusa(recusa?.details), avisos: [], jaFoi: true, depois: '' });
        return setMomento('feito');
      case 'reler':
        return lerORecado({ tom: 'aviso', titulo });
      default:
        setAlerta({ tom: 'critico', titulo, texto: 'Nada foi mandado.' });
        setMomento('conferir');
    }
  };

  const enviar = async (corpo: CorpoDoEnvio, naDuvida: boolean) => {
    setMomento('mandando');
    setAlerta(null);
    mexeu.current = true;
    let duvida = naDuvida;
    for (let vez = 1; ; vez++) {
      try {
        const r = await apiContratos.mandarRecado(corpo);
        if (!vivo.current) return;
        if (!r.envios.some((e) => e.situacao === 'mandando')) {
          guardado.current = null;
          if (!r.avisos.length && r.envios.every((e) => e.situacao === 'mandado')) return terminar.current(r.depois);
          setFeito({ envios: r.envios, avisos: r.avisos, jaFoi: false, depois: r.depois });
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

  const previa = recado?.previa ?? null;
  const mensagem = previa?.mensagens[0] ?? null;
  const impede = mensagem && !mensagem.canal ? mensagem.impede.join(' ') : null;
  /** Só copiar: o motivo de o Regem não mandar. */
  const soCopia = recado ? (recado.naoManda ?? impede) : null;
  const texto = !recado ? '' : soCopia ? (paraCopiar ?? mensagem?.texto ?? recado.texto) : mensagem ? (escritos[mensagem.rascunhoId] ?? mensagem.texto) : recado.texto;
  const cabe = texto.trim().length >= TEXTO_DO_RECADO.minimo && texto.trim().length <= TEXTO_DO_RECADO.maximo;
  const podeMandar = momento === 'conferir' && !!previa && !soCopia && cabe && digitouEnviar(digitou, previa.frase) && (!previa.pin || (pin.completo && !pin.travado));

  return {
    momento, recado, previa, mensagem, soCopia, texto, cabe, erro, alerta, digitou, setDigitou, feito, pin, podeMandar, lerORecado,
    mexeu: () => mexeu.current,
    escrever: (t: string) => {
      const novo = t.slice(0, TEXTO_DO_RECADO.maximo);
      if (soCopia || !mensagem) setParaCopiar(novo);
      else setEscritos((e) => ({ ...e, [mensagem.rascunhoId]: novo }));
    },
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

const DOS_CONTRATOS: Record<QualRecado, string> = {
  boleto: 'Escrever sobre o boleto', perguntas: 'As perguntas ao corretor', certificado: 'Pedir o certificado', quedas: 'Pedir o desconto das quedas', cancelar: 'A carta de saída', devolver: 'Pedir a retirada',
  compra: 'Pedir outra data de entrega',
};

export function MandarRecado({ chave, buscar, aoMudar, aoFechar, voltarPara }: {
  chave: QualRecado;
  /** Escreve o recado agora, com o que o contrato tem agora. */
  buscar: () => Promise<RecadoNaTela>;
  aoMudar: () => void;
  aoFechar: () => void;
  voltarPara?: string;
}) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const fechar = () => {
    if (m.mexeu()) aoMudar();
    aoFechar();
  };
  const m = useMandar(buscar, (depois) => {
    toast.success(`Mandado.${depois ? ` ${depois}` : ''}`, 9_000);
    fechar();
  });
  const { momento, recado: r, pin, alerta } = m;

  // O botão que a pessoa tocou some a cada passo: o foco vai para o que apareceu no lugar.
  const antes = useRef(momento);
  useEffect(() => {
    const mudou = antes.current !== momento;
    antes.current = momento;
    if (momento === 'lendo' || (momento === 'conferir' && !alerta && !(mudou && pin.aviso))) return;
    document.getElementById(`${base}-${momento !== 'conferir' ? 'andamento' : alerta ? 'alerta' : 'pin'}`)?.focus();
    // Só na mudança de passo e no alerta novo: o PIN digitado não pode puxar o cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momento, alerta, base]);

  const conferindo = momento === 'conferir' && !!r;
  let acao: React.ReactNode = null;
  if (conferindo && (m.soCopia || !m.previa))
    acao = (
      <Button type="button" className={BOTAO_DO_PE} onClick={() => void copiar(m.texto, 'Copiado. É só colar e mandar.')}>
        Copiar o texto
      </Button>
    );
  else if (conferindo && m.previa?.pin && pin.semPin)
    acao = (
      <Button type="button" className={BOTAO_DO_PE} onClick={() => pin.setCriando(true)}>
        Criar o PIN de aprovação
      </Button>
    );
  else if (conferindo)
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

  return (
    <>
      <Dialogo
        titulo={r?.titulo ?? DOS_CONTRATOS[chave]}
        aoFechar={fechar}
        fecharNoFundo={false}
        voltarPara={voltarPara}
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
          {(momento === 'lendo' || momento === 'conferir') && alerta && <Faixa id={id('alerta')} tom={alerta.tom} alerta titulo={alerta.titulo} texto={alerta.texto} />}
          {momento === 'lendo' && <Carregando texto="Escrevendo o recado…" linhas={3} />}
          {momento === 'erro' && (
            <Faixa id={id('andamento')} tom="critico" alerta titulo={m.erro} texto="Nada foi mandado.">
              <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={() => m.lerORecado()}>
                Tentar de novo
              </Button>
            </Faixa>
          )}
          {conferindo && <Conferir r={r} m={m} id={id} />}
          {momento === 'mandando' && <Faixa id={id('andamento')} tom="info" titulo="Mandando…" texto={`Se você fechar agora, a mensagem continua saindo, e a situação aparece ${chave === 'compra' ? 'ao abrir este recado de novo' : 'aqui no contrato'}.`} />}
          {momento === 'duvida' && (
            <Faixa id={id('andamento')} tom="aviso" alerta titulo="Ainda não sei se foi." texto="A resposta do envio não chegou. Nada sai de novo sozinho: confira de novo em instantes, ou fale com quem ia receber." />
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
              {m.feito.depois && <p className={`break-words ${texto2}`}>{m.feito.depois}</p>}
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

/** Para quem vai, o recado inteiro, que dá para mudar, e a frase que a pessoa digita. */
function Conferir({ r, m, id }: { r: RecadoNaTela; m: Mandando; id: (parte: string) => string }) {
  const { pin, previa: p, mensagem } = m;
  const manda = !!p && !m.soCopia;
  return (
    <>
      {r.ultimo && manda && <Faixa tom={TOM_DO_ENVIO[r.ultimo.situacao]} titulo={`Este recado já foi escrito ${r.ultimo.quando}.`} texto={r.ultimo.frase ?? undefined} />}
      {m.soCopia && <Faixa tom="aviso" titulo="O Regem não manda este recado." texto={m.soCopia} />}
      {!p && !m.soCopia && r.ultimo && <Faixa tom={TOM_DO_ENVIO[r.ultimo.situacao]} titulo={r.ultimo.selo} texto={r.ultimo.frase ?? undefined} />}
      <Pares>
        <Par rotulo="Para">
          {manda && mensagem ? (
            <>
              <b>{mensagem.fornecedor.nome}</b>
              {mensagem.quem && `, ${mensagem.quem}`}
              {mensagem.onde && <span className={`block break-words text-xs ${texto2}`}>{mensagem.onde}</span>}
            </>
          ) : (
            (r.comQuem ?? 'Falta dizer com quem é o contrato')
          )}
        </Par>
      </Pares>
      <div className="space-y-1.5">
        <Label htmlFor={id('texto')}>{m.soCopia || !p ? 'Pode mudar antes de copiar' : 'Pode mudar antes de mandar'}</Label>
        <textarea id={id('texto')} rows={9} className={AREA_DE_TEXTO} value={m.texto} aria-describedby={m.cabe ? undefined : id('texto-erro')} aria-invalid={m.cabe ? undefined : true} onChange={(e) => m.escrever(e.target.value)} />
        {!m.cabe && (
          <p id={id('texto-erro')} className="break-words text-xs font-semibold text-destructive">
            O recado precisa ter de {TEXTO_DO_RECADO.minimo} a {TEXTO_DO_RECADO.maximo.toLocaleString('pt-BR')} letras.
          </p>
        )}
        {mensagem?.emPdf && manda && <p className={`break-words text-xs ${texto2}`}>Pelo WhatsApp, este texto vai em um PDF, com um aviso curto antes.</p>}
      </div>
      {manda && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={id('frase')} className="block break-words">
              Para mandar, digite <b className="whitespace-nowrap font-mono">{p.frase}</b>
            </Label>
            <Input
              id={id('frase')}
              className="max-w-64"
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
              <BlocoDoPin p={pin} id={id('pin')} oQue="Este recado" aoConfirmar={m.mandar} />
            </>
          )}
        </>
      )}
    </>
  );
}
