'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { escritoDaPasta, marcadosDeInicio, PEDE_RELER, type PastaNaTela, type PastaQueFoi, type PecaDaPasta } from '@/lib/contratos-da-loja';
import { confirmouEscrevendo } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { EscrevaParaConfirmar } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '@/components/financeiro/contas/pin';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { Carregando } from '@/components/manutencao/pecas';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { baixarDaqui, semResposta } from '../fiscalizacao/pecas';
import { NO_ALTO, type DaJanela, type DoContrato } from './pecas';

// A PASTA DO ADVOGADO (CX-13): a pessoa marca os papéis, lê o que vai escrito e manda com "enviar", a quantidade e o PIN. Vai só para o advogado do cadastro, por um link com
// código. O papel que falta aparece com o motivo, e não se marca. Com o envio desligado, a pasta se baixa. Exame, atestado e papel de sócio não entram aqui.

type Estado = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'pronta'; p: PastaNaTela };

export function APasta({ d, aoIrAoAdvogado, aoFechar, aoMudar }: DoContrato & { aoIrAoAdvogado?: () => void }) {
  const base = useId();
  const [estado, setEstado] = useState<Estado>({ tipo: 'lendo' });
  const [marcados, setMarcados] = useState<PecaDaPasta[]>([]);
  const [escrito, setEscrito] = useState('');
  const [aviso, setAviso] = useState('');
  const [erro, setErro] = useState('');
  const [fazendo, setFazendo] = useState<'' | 'mandar' | 'baixar'>('');
  const ler = useRef(soAMaisNova()).current;
  const jaLida = useRef<PastaNaTela | null>(null);
  const chave = useRef(uuid());
  const pin = usePin(apiContratos.pin);

  const carregar = useCallback(
    (porque = '') => {
      setEstado({ tipo: 'lendo' });
      setAviso(porque);
      setEscrito('');
      void ler(
        () => apiContratos.pasta(d.id),
        (p) => {
          // O que a pessoa desmarcou continua desmarcado; o papel que chegou agora entra marcado.
          const antes = jaLida.current;
          setMarcados((m) => (antes ? marcadosDeInicio(p).filter((c) => m.includes(c) || !antes.itens.some((i) => i.chave === c && !i.porque)) : marcadosDeInicio(p)));
          jaLida.current = p;
          setEstado({ tipo: 'pronta', p });
        },
        (e) => setEstado({ tipo: 'erro', msg: handleApiError(e, 'Não consegui montar a pasta agora.') }),
      );
    },
    [d.id, ler],
  );
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const p = estado.tipo === 'pronta' ? estado.p : null;
  const n = marcados.length;
  const pronto = !!p?.para && !p.naoManda && n > 0 && confirmouEscrevendo('enviar', n, escrito) && pin.completo && !pin.travado;

  const mandar = async () => {
    if (!pronto || !p?.para || fazendo) return;
    setFazendo('mandar');
    setErro('');
    pin.setAviso('');
    try {
      const r = await apiContratos.mandarPasta(d.id, { itens: marcados, para: p.para.id, visto: p.visto, escrito: escrito.trim(), pin: pin.pin, chave: chave.current });
      // "Mandada" só com a entrega registrada: o que ainda não saiu é dito assim.
      if (r.pendente) toast.info(r.feito, 12_000);
      else toast.success(r.feito, 9_000);
      aoMudar();
      aoFechar();
    } catch (e) {
      if (pin.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        chave.current = uuid();
        aoMudar();
        return carregar(handleApiError(e));
      }
      // Sem resposta, a chave fica: o toque seguinte é o mesmo, e a pasta não vai duas vezes.
      if (!semResposta(e)) chave.current = uuid();
      setErro(semResposta(e) ? 'Não tive resposta do Regem. Confira a internet, digite o PIN e toque de novo: a pasta não vai duas vezes.' : handleApiError(e));
    } finally {
      pin.setPin('');
      setFazendo('');
    }
  };
  const baixar = async () => {
    if (!n || fazendo) return;
    setFazendo('baixar');
    if (await baixarDaqui(() => apiContratos.baixarPasta(d.id, marcados), 'Não consegui juntar a pasta agora. Tente de novo.')) aoMudar();
    setFazendo('');
  };

  if (pin.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => pin.setCriando(false)}
        aoSalvar={() => {
          pin.setCriando(false);
          pin.abrir();
        }}
      />
    );
  const manda = !!p && !p.naoManda;
  return (
    <Dialogo
      titulo={manda || !p ? 'Mandar a pasta ao advogado' : 'A pasta do advogado'}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      largura="lg"
      voltarPara={NO_ALTO}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial disabled={fazendo === 'mandar'} onClick={aoFechar}>
            Voltar
          </Button>
          {p && (
            <Button type="button" variant={manda ? 'outline' : 'default'} className={BOTAO_DO_PE} disabled={!n || !!fazendo} onClick={() => void baixar()}>
              {fazendo === 'baixar' ? 'Juntando…' : 'Baixar a pasta'}
            </Button>
          )}
          {manda &&
            (pin.semPin ? (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => pin.setCriando(true)}>
                Criar o PIN de aprovação
              </Button>
            ) : (
              <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || !!fazendo} onClick={() => void mandar()}>
                {fazendo === 'mandar' ? 'Mandando…' : 'Mandar'}
              </Button>
            ))}
        </>
      }
    >
      <div className="space-y-4 text-sm" data-pasta={estado.tipo}>
        {aviso && <Faixa tom="aviso" alerta titulo={aviso} texto="Confira de novo antes de mandar. Nada foi mandado." />}
        {estado.tipo === 'lendo' && <Carregando texto="Montando a pasta…" linhas={4} />}
        {estado.tipo === 'erro' && (
          <Faixa tom="critico" alerta titulo={estado.msg} texto="Nada foi mandado.">
            <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={() => carregar()}>
              Tentar de novo
            </Button>
          </Faixa>
        )}
        {p && (
          <OQueVai
            p={p}
            id={base}
            marcados={marcados}
            aoMarcar={(c, sim) => {
              setMarcados(p.itens.map((i) => i.chave).filter((x) => (x === c ? sim : marcados.includes(x))));
              setEscrito('');
            }}
            escrito={escrito}
            aoEscrever={setEscrito}
            pin={pin}
            aoIrAoAdvogado={aoIrAoAdvogado}
            aoMandar={() => void mandar()}
          />
        )}
        {erro && <Faixa tom="critico" alerta titulo={erro} />}
      </div>
    </Dialogo>
  );
}

function OQueVai({ p, id, marcados, aoMarcar, escrito, aoEscrever, pin, aoIrAoAdvogado, aoMandar }: {
  p: PastaNaTela;
  id: string;
  marcados: readonly PecaDaPasta[];
  aoMarcar: (c: PecaDaPasta, sim: boolean) => void;
  escrito: string;
  aoEscrever: (v: string) => void;
  pin: PinAberto;
  aoIrAoAdvogado?: () => void;
  aoMandar: () => void;
}) {
  const n = marcados.length;
  return (
    <>
      {p.naoManda && (
        <Faixa tom="aviso" titulo={p.naoManda.frase} texto="Você pode baixar a pasta e mandar por fora.">
          {p.naoManda.onde &&
            (aoIrAoAdvogado ? (
              <Button type="button" variant="outline" size="sm" className="mt-2 h-auto min-h-9 whitespace-normal bg-card" onClick={aoIrAoAdvogado}>
                Cadastrar o advogado
              </Button>
            ) : (
              <span className="mt-1 block break-words">
                Onde cadastrar:{' '}
                <Link href={p.naoManda.onde.rota} className="font-semibold underline underline-offset-2">
                  {p.naoManda.onde.texto}
                </Link>
              </span>
            ))}
        </Faixa>
      )}
      <Pares>
        {p.para && <Par rotulo="Para">{p.para.nome}</Par>}
        <Par rotulo="Sobre">{p.nome}</Par>
      </Pares>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1 font-semibold">O que vai</legend>
        {p.itens.map((i) =>
          i.porque ? (
            <p key={i.chave} className={`break-words rounded-lg border border-dashed border-input p-3 ${texto2}`}>
              <b className="block text-foreground">{i.nome}</b>
              Não vai: {i.porque.charAt(0).toLowerCase()}
              {i.porque.slice(1)}
            </p>
          ) : (
            <Marca key={i.chave} id={`${id}-${i.chave}`} marcada={marcados.includes(i.chave)} aoMudar={(sim) => aoMarcar(i.chave, sim)}>
              <b className="block">{i.nome}</b>
              <span className={`block text-xs ${texto2}`}>{i.sub}</span>
            </Marca>
          ),
        )}
      </fieldset>
      <section className="space-y-1.5" aria-labelledby={`${id}-escrito`}>
        <h3 id={`${id}-escrito`} className="font-semibold">
          O que vai escrito
        </h3>
        <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-secondary/40 p-3">{escritoDaPasta(p, marcados)}</p>
      </section>
      {!p.naoManda && n === 0 && <p className="font-semibold">Marque pelo menos um papel.</p>}
      {!p.naoManda && n > 0 && (
        <>
          <EscrevaParaConfirmar id={`${id}-enviar`} verbo="enviar" para="mandar" numero={n} valor={escrito} aoMudar={aoEscrever} aoEnviar={() => pin.campo.current?.focus()} />
          <BlocoDoPin p={pin} id={`${id}-pin`} oQue="Mandar a pasta" aoConfirmar={aoMandar} />
          <p className={`break-words text-xs ${texto2}`}>O link vai por e-mail, e o código que o abre, pelo WhatsApp. Mandar a pasta não para prazo nenhum.</p>
        </>
      )}
    </>
  );
}

/** As pastas que já foram: se o advogado abriu, e o que ainda dá para fazer com o link. */
export function AsPastas({ contratoId, pastas, aoMudar }: { contratoId: string; pastas: readonly PastaQueFoi[]; aoMudar: DaJanela['aoMudar'] }) {
  const [parando, setParando] = useState<PastaQueFoi | null>(null);
  const [fazendo, setFazendo] = useState(false);
  const fazer = async (acao: () => Promise<{ feito: string }>) => {
    if (fazendo) return;
    setFazendo(true);
    try {
      toast.success((await acao()).feito, 7000);
      setParando(null);
      aoMudar();
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui fazer isso agora. Tente de novo.'), 8000);
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        setParando(null);
        aoMudar();
      }
    } finally {
      setFazendo(false);
    }
  };
  return (
    <ul className="space-y-3">
      {pastas.map((x) => (
        <li key={x.id}>
          <Faixa tom={x.tom === 'warn' ? 'aviso' : x.tom} titulo={x.frase}>
            <span className="block break-words">
              {x.papeis === 1 ? 'Um papel' : `${x.papeis} papéis`} para {x.para}, {x.quando}
              {x.quem ? `, por ${x.quem}` : ''}.
            </span>
            {x.vale && (
              <span className="mt-2 flex flex-wrap gap-2">
                {x.foi && (
                  <Button type="button" size="sm" variant="outline" className="bg-card" disabled={fazendo} onClick={() => void fazer(() => apiContratos.lembrarPasta(contratoId, x.id))}>
                    Lembrar o advogado
                  </Button>
                )}
                <Button type="button" size="sm" variant="outline" className="bg-card" disabled={fazendo} onClick={() => setParando(x)}>
                  Parar o link
                </Button>
              </span>
            )}
          </Faixa>
        </li>
      ))}
      {parando && (
        <Dialogo
          alerta
          titulo="Parar o link desta pasta?"
          aoFechar={() => setParando(null)}
          voltarPara={NO_ALTO}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial disabled={fazendo} onClick={() => setParando(null)}>
                Voltar
              </Button>
              <Button type="button" variant="destructive" className={BOTAO_DO_PE} disabled={fazendo} onClick={() => void fazer(() => apiContratos.pararPasta(contratoId, parando.id))}>
                {fazendo ? 'Um instante…' : 'Parar o link'}
              </Button>
            </>
          }
        >
          <p className="text-sm">O link que foi para {parando.para} deixa de abrir. O que já foi baixado continua com quem baixou.</p>
        </Dialogo>
      )}
    </ul>
  );
}
