'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiCompras } from '@/lib/api-compras-prontas';
import { emLista, reaisDe, type PedidoNaGaveta } from '@/lib/compras-prontas';
import { recadoDeMandado, textoIgual, type EnvioNaTela, type OQueSeManda, type PortaDoEnvio, type PreviaDoEnvio, type QuemVai } from '@/lib/envio-ao-fornecedor';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin } from '@/components/financeiro/contas/pin';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { FaixaDoPlastico } from '../faixa-do-plastico';
import { OEnvio } from './envio';
import { useMandar, type Mandando, type Recado } from './usar-mandar';

// "MANDAR O PEDIDO?" (protótipo `mockups/regem-compras-e-fornecedores.html`, CF-7 a CF-10): um diálogo só, para o pedido, a cotação, a
// cobrança da diferença e os dois recados ao fornecedor (a licença e outra hora). Mostra para quem vai, quanto é, se cabe no teto do dia e a
// mensagem, que dá para mudar. Só sai depois de a pessoa digitar "enviar" e o número; acima do teto, para quem nunca entregou e em toda
// cobrança, com o PIN de aprovação também. O gerente acima do teto pede ao presidente, e a cobrança ele só lê. A pergunta à operadora do vale
// usa o mesmo diálogo, com a porta dela (`porta`).

const TITULO: Readonly<Record<OQueSeManda, string>> = {
  pedido: 'Mandar o pedido', cotacao: 'Mandar a cotação', cobranca: 'Mandar a cobrança', licenca: 'Pedir a licença', hora: 'Pedir outra hora', vale: 'Mandar a pergunta',
};
const DEPOIS: Readonly<Record<OQueSeManda, string>> = {
  pedido: 'em Estoque › Pedidos', cotacao: 'na cotação, em Estoque › Preços', cobranca: 'na diferença, em Estoque › Recebimento', licenca: 'no cadastro dele', hora: 'no cadastro dele',
  vale: 'no vale, em Taxas do mês',
};
/** Sem e-mail e sem WhatsApp que valha: o que a pessoa faz com o texto. */
const POR_FORA: Readonly<Record<OQueSeManda, string>> = {
  pedido: 'Volte e abra a mensagem pronta no seu WhatsApp ou no seu e-mail.',
  cotacao: 'Copie o texto abaixo e mande por fora. Depois, anote o preço que ele responder.',
  cobranca: 'Copie o texto abaixo e mande por fora. Depois, toque em "Eu falo com ele" na diferença.',
  licenca: 'Copie o texto abaixo e mande por fora. Quando a licença chegar, guarde a foto dela no cadastro dele.',
  hora: 'Copie o texto abaixo e mande por fora. Se ele aceitar, mude a hora em "Quando entrega".',
  vale: 'Copie o texto abaixo e mande por fora. Depois, toque em "Já mandei por fora" no vale.',
};

export function Mandar({ tipo, itens, limite, voltarPara, aoFechar, aoMandar, aoPedir, porta = apiCompras }: {
  tipo: OQueSeManda;
  itens: readonly QuemVai[];
  /** "Mande até hoje, 15:00": o prazo do pedido, para quem pede ao presidente. */
  limite?: string;
  voltarPara?: string;
  /** `mexeu`: algo pode ter mudado, e quem abriu relê. */
  aoFechar: (mexeu: boolean) => void;
  /** Tudo foi: o recado já apareceu. */
  aoMandar: (envios: EnvioNaTela[]) => void;
  aoPedir?: (p: PedidoNaGaveta) => void;
  /** Sem ela, a das compras. */
  porta?: PortaDoEnvio;
}) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const m = useMandar(itens, (r) => {
    toast.success(recadoDeMandado(tipo, r.envios), 9_000);
    aoMandar(r.envios);
  }, porta);
  const { momento, previa: p, pin } = m;
  const [pedindo, setPedindo] = useState(false);
  const [recadoDoPedir, setRecadoDoPedir] = useState<Recado | null>(null);
  const recado = recadoDoPedir ?? m.recado;

  // O botão que a pessoa tocou some a cada passo: o foco vai para o que apareceu no lugar.
  const antes = useRef(momento);
  useEffect(() => {
    const mudou = antes.current !== momento;
    antes.current = momento;
    if (momento === 'conferir' && !recado && !(mudou && pin.aviso)) return;
    if (momento === 'lendo') return;
    const onde = momento !== 'conferir' ? 'andamento' : recado ? 'recado' : 'pin';
    document.getElementById(`${base}-${onde}`)?.focus();
    // Só na mudança de passo e no recado novo: o PIN digitado não pode puxar o cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momento, recado, base]);

  async function pedir() {
    const [quem] = p?.mensagens ?? [];
    if (!quem || pedindo) return;
    setPedindo(true);
    setRecadoDoPedir(null);
    try {
      const novo = await apiCompras.pedirAoPresidente(quem.rascunhoId, quem.versao);
      toast.success('Pedido ao presidente.');
      aoPedir?.(novo);
    } catch (e) {
      setPedindo(false);
      setRecadoDoPedir({ tom: 'critico', titulo: handleApiError(e, 'Não consegui pedir agora.'), texto: 'Nada foi mandado.' });
    }
  }

  const conferindo = momento === 'conferir' && !!p;
  const mandavel = conferindo && p.acao === 'mandar' && !m.semCanalNenhum;
  const fechar = () => aoFechar(m.mexeu() || !!recadoDoPedir);

  let acao: React.ReactNode = null;
  if (mandavel && p.pin && pin.semPin) acao = <Button type="button" className={BOTAO_DO_PE} onClick={() => pin.setCriando(true)}>Criar o PIN de aprovação</Button>;
  else if (mandavel) acao = <Button type="button" className={BOTAO_DO_PE} disabled={!m.podeMandar} onClick={m.mandar}>Mandar</Button>;
  else if (conferindo && p.acao === 'pedir') acao = <Button type="button" className={BOTAO_DO_PE} disabled={pedindo} onClick={() => void pedir()}>{pedindo ? 'Pedindo…' : 'Pedir ao presidente'}</Button>;
  else if (momento === 'mandando') acao = <Button type="button" className={BOTAO_DO_PE} disabled>Mandando…</Button>;
  else if (momento === 'duvida') acao = <Button type="button" className={BOTAO_DO_PE} onClick={m.conferirDeNovo}>Conferir de novo</Button>;

  return (
    <>
      <Dialogo titulo={tituloDe(tipo, conferindo ? p : null)} aoFechar={fechar} fecharNoFundo={false} voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={fechar}>{acao && momento === 'conferir' ? 'Voltar' : 'Fechar'}</Button>
            {acao}
          </>
        }>
        <div className="space-y-4" data-mandar={momento}>
          {(momento === 'lendo' || momento === 'conferir') && recado && <Faixa id={id('recado')} tom={recado.tom} alerta titulo={recado.titulo} texto={recado.texto} />}
          {momento === 'lendo' && (
            <div aria-busy="true">
              <p className="sr-only" role="status">Preparando a mensagem…</p>
              <SkeletonList rows={3} />
            </div>
          )}
          {momento === 'erro' && (
            <Faixa id={id('andamento')} tom="critico" alerta titulo={m.erro} texto="Nada foi mandado.">
              <Button type="button" variant="outline" size="sm" className="mt-2 bg-card" onClick={() => m.lerPrevia()}>Tentar de novo</Button>
            </Faixa>
          )}
          {conferindo && p.acao === 'mandar' && <Conferir tipo={tipo} p={p} m={m} id={id} />}
          {conferindo && p.acao === 'pedir' && <Pedir p={p} limite={limite} />}
          {conferindo && p.acao === 'nao' && (
            <>
              <Faixa tom="neutro" titulo={p.porque ?? 'Você não manda pedido ao fornecedor.'} />
              {/* O gerente que vê valores lê a cobrança que ele preparou: quem manda é o presidente. */}
              {tipo === 'cobranca' && <SoLer p={p} />}
            </>
          )}
          {momento === 'mandando' && (
            <Faixa id={id('andamento')} tom="info" titulo="Mandando…" texto={`Se você fechar agora, a mensagem continua saindo, e a situação aparece ${DEPOIS[tipo]}.`} />
          )}
          {momento === 'duvida' && (
            <Faixa id={id('andamento')} tom="aviso" alerta titulo="Ainda não sei se foi." texto={`A resposta do envio não chegou. Nada sai de novo sozinho: confira de novo em instantes, ou fale com ${tipo === 'vale' ? 'a operadora' : 'o fornecedor'}.`} />
          )}
          {momento === 'feito' && m.feito && (
            <div id={id('andamento')} tabIndex={-1} className="space-y-4 outline-none">
              {m.feito.jaFoi && <Faixa tom="info" titulo="Já tinha sido mandado. Nada saiu de novo." />}
              {m.feito.avisos.map((a) => <Faixa key={a} tom="aviso" titulo={a} />)}
              {m.feito.envios.map((e) => <OEnvio key={e.id} e={e} manda marca={tipo !== 'vale'} ela={tipo === 'vale'} resolver={porta.resolver} aoMudar={m.trocar} />)}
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

function tituloDe(tipo: OQueSeManda, p: PreviaDoEnvio | null): string {
  if (!p) return TITULO[tipo];
  if (p.acao === 'pedir') return 'Pedir ao presidente?';
  if (p.acao !== 'mandar') return tipo === 'cobranca' ? 'A mensagem da cobrança' : TITULO[tipo];
  if (tipo === 'cobranca') return `${TITULO.cobranca}?`;
  const quem = p.mensagens.length === 1 ? p.mensagens[0].fornecedor.nome : `${p.mensagens.length} fornecedores`;
  return `${TITULO[tipo]} ${tipo === 'licenca' || tipo === 'hora' ? 'a' : 'para'} ${quem}?`;
}

/** Para quem a mensagem vai, e por onde. */
function VaiPara({ p }: { p: PreviaDoEnvio }) {
  return (
    <Par rotulo="Vai para">
      {p.mensagens.map((x) => (
        <span key={x.rascunhoId} className="block break-words">
          {p.mensagens.length > 1 && <b>{x.fornecedor.nome}: </b>}
          {x.quem}
          {x.onde && <span className={`block break-words text-xs ${texto2}`}>{x.onde}</span>}
        </span>
      ))}
    </Par>
  );
}
/** O crédito que se pede, e o que vai junto dele. */
function OCredito({ credito }: { credito: NonNullable<PreviaDoEnvio['credito']> }) {
  return (
    <>
      {credito.valorCentavos !== null && <Par rotulo="Valor"><b className="whitespace-nowrap font-mono">{reaisDe(credito.valorCentavos)}</b></Par>}
      <Par rotulo="Vai junto">{credito.vaiJunto}</Par>
    </>
  );
}

/** A cobrança pronta, para o gerente conferir: nada aqui manda. */
function SoLer({ p }: { p: PreviaDoEnvio }) {
  return (
    <>
      <Pares>
        {p.mensagens.some((x) => x.canal) && <VaiPara p={p} />}
        {p.credito && <OCredito credito={p.credito} />}
      </Pares>
      {p.mensagens.map((x) => (
        <p key={x.rascunhoId} className="whitespace-pre-wrap break-words rounded-md border border-border bg-secondary p-3 text-sm">{x.texto}</p>
      ))}
    </>
  );
}

/** O que sai, para quem, quanto é, e a frase que a pessoa digita. */
function Conferir({ tipo, p, m, id }: { tipo: OQueSeManda; p: PreviaDoEnvio; m: Mandando; id: (parte: string) => string }) {
  const { pin } = m;
  const caixas = textoIgual(p.mensagens) ? [p.mensagens] : p.mensagens.map((x) => [x]);
  return (
    <>
      {m.fora.map((x) => <Faixa key={x.rascunhoId} tom="aviso" titulo={`Não vai para ${x.fornecedor.nome}.`} texto={x.impede.join(' ')} />)}
      {m.semMarca.length > 0 && <Faixa tom="aviso" titulo={`Falta escolher a marca de ${emLista(m.semMarca)}.`} texto="Volte ao pedido e escolha." />}
      {m.semCanalNenhum && (
        <Faixa tom="critico" titulo="Não dá para mandar pelo Regem.">
          {p.mensagens.map((x) => (
            <span key={x.rascunhoId} className="block break-words">{p.mensagens.length > 1 ? `${x.fornecedor.nome}: ` : ''}{x.impede.join(' ')}</span>
          ))}
          <span className="mt-1 block break-words">{POR_FORA[tipo]}</span>
        </Faixa>
      )}
      {p.plastico && <FaixaDoPlastico aviso={p.plastico} />}
      <Pares>
        {!m.semCanalNenhum && <VaiPara p={p} />}
        {p.valorCentavos !== null && <Par rotulo="Valor"><b className="whitespace-nowrap font-mono">{reaisDe(p.valorCentavos)}</b></Par>}
        {p.credito && <OCredito credito={p.credito} />}
        {p.teto && (
          <Par rotulo="Teto do dia">
            <b>{p.teto.titulo}</b>
            <span className={`block break-words text-xs ${texto2}`}>{p.teto.texto}</span>
          </Par>
        )}
      </Pares>
      {caixas.map((caixa) => {
        const [x] = caixa;
        const campo = id(`texto-${x.rascunhoId}`);
        const paraTodos = caixa.length > 1;
        return (
          <div key={x.rascunhoId} className="space-y-1.5">
            <Label htmlFor={campo}>{paraTodos ? `A mensagem, igual para os ${caixa.length}` : caixas.length > 1 ? `A mensagem para ${x.fornecedor.nome}` : 'A mensagem'}</Label>
            <textarea id={campo} rows={7} className={AREA_DE_TEXTO} readOnly={m.semCanalNenhum} value={m.textoDe(x)} onChange={(e) => m.escrever(caixa.map((c) => c.rascunhoId), e.target.value)} />
            {caixa.some((c) => c.emPdf) && <p className={`break-words text-xs ${texto2}`}>Pelo WhatsApp, este texto vai em um PDF, com um aviso curto antes.</p>}
          </div>
        );
      })}
      {!m.semCanalNenhum && (
        <>
          <div className="space-y-1.5">
            <Label htmlFor={id('frase')} className="block break-words">Para mandar, digite <b className="whitespace-nowrap font-mono">{p.frase}</b></Label>
            <Input id={id('frase')} value={m.digitou} maxLength={60} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={(e) => m.setDigitou(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') m.mandar();
              }} />
          </div>
          {p.pin && (
            <>
              {p.avisosDoPin.map((a) => <Faixa key={a} tom="aviso" titulo={a} />)}
              <BlocoDoPin p={pin} id={id('pin')} oQue="Este envio" aoConfirmar={m.mandar} />
            </>
          )}
        </>
      )}
    </>
  );
}

/** O gerente acima do teto: o pedido fica marcado, e quem manda é o presidente. */
function Pedir({ p, limite }: { p: PreviaDoEnvio; limite?: string }) {
  const [x] = p.mensagens;
  return (
    <>
      <p className="break-words text-sm">{p.porque}</p>
      <Pares>
        <Par rotulo="Pedido">Nº {x.numero}, {x.fornecedor.nome}</Par>
        {limite && <Par rotulo="Prazo">{limite}</Par>}
      </Pares>
      <p className={`break-words text-sm ${texto2}`}>O presidente vê em Estoque › Pedidos que você pediu, com o prazo. Se for para já, fale com ele também.</p>
    </>
  );
}
