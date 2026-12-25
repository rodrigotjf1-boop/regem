'use client';

import { useState } from 'react';
import { ApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import {
  A_QUEM,
  diaBr,
  diaComSemana,
  diaInteiro,
  emReais,
  motivoServe,
  O_QUE_E,
  type CreditoACasar,
  type Feito,
  type ParaTirar,
  type RecebivelAberto,
} from '@/lib/conciliacao';
import { texto2 } from '@/components/ui/lista';
import { Faixa, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { CopiarTexto, Motivo, Quadro, TextoPronto, useEnvio } from './quadro';

// AS DECISÕES DE UM RECEBÍVEL, cada uma em diálogo (protótipo `mockups/regem-conciliacao.html`): aceitar a diferença, reconhecer ou não o
// contrato do repasse retido, casar com um crédito do extrato, dizer o que é o dinheiro sem venda, desfazer, e o texto para perguntar ou
// contestar. Nenhuma paga, transfere, antecipa ou contesta: o texto, quem manda é a pessoa (CN-14).

export type DialogoDoRecebivel =
  | { tipo: 'aceitar' | 'reconhecer' | 'nao_reconheco' | 'contestar' | 'perguntar' | 'classificar' | 'desmarcar' }
  | { tipo: 'casar'; credito: CreditoACasar }
  | { tipo: 'desfazer'; item: Extract<ParaTirar, { que: 'decisao' }> };

interface Props {
  r: RecebivelAberto;
  aoFechar: () => void;
  aoFeito: (f: Feito) => void;
  aoReler: () => void;
}

const visto = (r: RecebivelAberto) => ({ mes: r.mes, chave: r.linha.chave, versao: r.linha.versao });
const resumoDe = ({ linha }: RecebivelAberto) => [linha.nome, linha.loja, linha.detalhe].filter(Boolean).join(' · ');

/** Sem resposta do servidor: o recebível já não é o que estava na tela? */
async function mudouOuSaiu(r: RecebivelAberto): Promise<boolean> {
  try {
    return (await apiConciliacao.recebivel(r.mes, r.linha.chave)).linha.versao !== r.linha.versao;
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return true;
    throw e;
  }
}
const useDecisao = ({ r, aoFeito, aoReler }: Props, p?: ReturnType<typeof usePin>) => useEnvio<Feito>({ p, mudou: () => mudouOuSaiu(r), aoFeito, aoReler });

function Aceitar(props: Props) {
  const { r, aoFechar } = props;
  const p = usePin(apiConciliacao.pin);
  const envio = useDecisao(props, p);
  const [motivo, setMotivo] = useState('');
  const a = r.acoes.aceitar!;
  const valor = emReais(a.centavos);
  const pronto = motivoServe(motivo) && p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.aceitar(visto(r), motivo.trim(), p.pin));
  };
  return (
    <Quadro
      titulo={a.tipo === 'golpe' ? `Aceitar a perda de ${valor}?` : a.tipo === 'nao_caiu' ? `Aceitar que ${valor} não vem?` : `Aceitar ${valor}?`}
      resumo={resumoDe(r)}
      botao="Aceitar com o PIN"
      pronto={pronto}
      envio={envio}
      p={p}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <Pares>
        <Par rotulo="Fica registrado">Um &quot;Ajuste de conciliação&quot; de {valor}, com a data de hoje e o seu motivo. Não entra no DRE até a contabilidade dizer a conta.</Par>
        <Par rotulo="No mês">Sai do que pede você e entra em &quot;Explicado ou aceito&quot;.</Par>
      </Pares>
      {a.tipo === 'golpe' && r.contestar && !r.contestar.passou && (
        <Faixa tom="info" titulo="Aceitar não tira o direito de contestar">
          O prazo continua até {diaInteiro(r.contestar.ate)}. Se a contestação der certo, o crédito volta: case com ele aqui, e este ajuste é estornado.
        </Faixa>
      )}
      <Motivo id="aceitar-motivo" rotulo="Por que aceitar?" exemplo="Por exemplo: conferi no portal; é a reclamação do pedido de 27/11." valor={motivo} aoMudar={setMotivo} />
      <BlocoDoPin p={p} id="aceitar-pin" oQue="Aceitar" aoConfirmar={enviar} />
      <p className={`text-xs ${texto2}`}>Nenhum dinheiro se move: fica registrado que a diferença não vem.</p>
    </Quadro>
  );
}

function Reconhecer(props: Props) {
  const { r, aoFechar } = props;
  const p = usePin(apiConciliacao.pin);
  const envio = useDecisao(props, p);
  const pronto = p.completo && !p.travado;
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.reconhecer(visto(r), p.pin));
  };
  return (
    <Quadro titulo="Reconhecer o contrato?" resumo={resumoDe(r)} botao="Reconhecer com o PIN" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <Faixa tom="info" titulo="O que muda">
        O Regem anota &quot;retido por um contrato que você reconhece&quot; e deixa de pedir você; o recebível sai da diferença do mês como explicado. Nada é pago nem transferido.
      </Faixa>
      <BlocoDoPin p={p} id="reconhecer-pin" oQue="Reconhecer" aoConfirmar={enviar} />
    </Quadro>
  );
}

const PASSOS_DE_QUEM_NAO_RECONHECE = [
  ['Ligue para o iFood pelo telefone do Portal do Parceiro', 'Peça o número do contrato, a instituição e a data.'],
  ['Ligue para o seu banco pelo número do site oficial ou do cartão', 'Diga que não reconhece a negociação dos recebíveis.'],
  ['Nunca use um telefone que chegou por mensagem', 'Nem pelo WhatsApp, nem por e-mail.'],
];

function NaoReconheco(props: Props) {
  const { r, aoFechar } = props;
  const envio = useDecisao(props);
  return (
    <Quadro
      titulo="Não reconheço o contrato"
      resumo={resumoDe(r)}
      botao={'Anotar "não reconheço"'}
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiConciliacao.anotar(visto(r), 'nao_reconheco'))}
      extra={r.pergunta && <CopiarTexto texto={r.pergunta.texto} />}
    >
      <ol className="space-y-2">
        {PASSOS_DE_QUEM_NAO_RECONHECE.map(([titulo, apoio], i) => (
          <li key={titulo} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-secondary font-mono text-xs font-bold" aria-hidden="true">
              {i + 1}
            </span>
            <span className="min-w-0 break-words">
              <b className="block">{titulo}</b>
              <span className={texto2}>{apoio}</span>
            </span>
          </li>
        ))}
      </ol>
      {r.pergunta && <TextoPronto id="nao-reconheco-texto" texto={r.pergunta.texto} />}
    </Quadro>
  );
}

/** O texto para quem paga, a prova que vai junto, e a anotação de que a pessoa mandou. */
function Texto({ props, titulo, intro, onde, anotar, children }: {
  props: Props;
  titulo: string;
  intro: string;
  onde: string;
  /** A anotação que ainda cabe; sem ela, o diálogo é só o texto para copiar de novo. */
  anotar: { rotulo: string; tipo: 'perguntei' | 'contestei' } | null;
  children?: React.ReactNode;
}) {
  const { r, aoFechar } = props;
  const envio = useDecisao(props);
  const texto = r.pergunta!.texto;
  return (
    <Quadro
      titulo={titulo}
      resumo={resumoDe(r)}
      botao={anotar?.rotulo}
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => anotar && void envio.mandar(() => apiConciliacao.anotar(visto(r), anotar.tipo))}
      extra={<CopiarTexto texto={texto} principal={!anotar} />}
    >
      <p>{intro}</p>
      {children}
      <TextoPronto id="texto-pronto" texto={texto} />
      <Pares>
        <Par rotulo="Onde mandar">{onde}</Par>
        {r.prova.frases.length > 0 && <Par rotulo="A prova">{r.prova.frases.join(' ')}</Par>}
      </Pares>
    </Quadro>
  );
}

function Perguntar(props: Props) {
  const { r } = props;
  const quem = A_QUEM[r.linha.canal];
  return (
    <Texto
      props={props}
      titulo={r.linha.situacao === 'retido' ? 'O texto para o iFood' : (quem?.botao ?? 'O texto para perguntar')}
      intro="Montei o texto com o que mostra a diferença. Quem manda é você, pelo canal oficial; o Regem não abre contestação."
      onde={quem?.onde ?? 'No canal oficial de quem paga.'}
      anotar={r.acoes.perguntei ? { rotulo: 'Anotar que perguntei', tipo: 'perguntei' } : null}
    />
  );
}

function Contestar(props: Props) {
  const { r } = props;
  const saiu = r.linha.debitos.find((d) => d.tipo === 'golpe') ?? r.linha.debitos[0];
  return (
    <Texto
      props={props}
      titulo="Contestar a devolução"
      intro="É pelo provedor do Pix. O provedor e o banco de quem pagou analisam; o Regem não contesta sozinho."
      onde={A_QUEM.pix!.onde}
      anotar={r.acoes.contestei ? { rotulo: 'Anotar que contestei', tipo: 'contestei' } : null}
    >
      <Pares>
        <Par rotulo="A devolução">{[r.linha.previsto && diaComSemana(r.linha.previsto, r.hoje), saiu && emReais(saiu.centavos)].filter(Boolean).join(' · ')}</Par>
        {r.contestar && <Par rotulo="Contestar até">{r.contestar.passou ? `${diaInteiro(r.contestar.ate)}: o prazo passou` : diaInteiro(r.contestar.ate)}</Par>}
      </Pares>
    </Texto>
  );
}

function Classificar(props: Props) {
  const { r, aoFechar, aoReler, aoFeito } = props;
  const [tipo, setTipo] = useState<string>(O_QUE_E[0].v);
  const [lembrar, setLembrar] = useState(false);
  const c = r.linha.caiu[0];
  const lancamentoId = r.acoes.issoEOQue!;
  const envio = useEnvio<Feito>({
    mudou: () => mudouOuSaiu(r),
    // A linha existia só porque ninguém tinha dito o que era: com a resposta, ela sai do mês.
    aoFeito,
    aoReler,
  });
  return (
    <Quadro
      titulo="Isso é o quê?"
      resumo={c ? `Entrou ${emReais(c.centavos)} em ${diaBr(c.dia, r.hoje)}${c.conta ? `, conta ${c.conta}` : ''} · ${r.linha.loja}` : resumoDe(r)}
      botao="Salvar"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(async () => ({ mes: r.mes, chave: null, ...(await apiConciliacao.classificar(lancamentoId, tipo, lembrar)) }))}
    >
      <fieldset className="space-y-2">
        <legend className="mb-1 font-semibold">O que é</legend>
        {O_QUE_E.map((o) => (
          <label key={o.v} htmlFor={`o-que-e-${o.v}`} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-input bg-card px-3 py-2">
            <input id={`o-que-e-${o.v}`} type="radio" name="o-que-e" checked={tipo === o.v} onChange={() => setTipo(o.v)} className="h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
            <span className="min-w-0 break-words">{o.rotulo}</span>
          </label>
        ))}
      </fieldset>
      <Marca id="o-que-e-lembrar" marcada={lembrar} aoMudar={setLembrar}>
        Lembrar para os próximos parecidos
      </Marca>
      <p className={`text-xs ${texto2}`}>
        Não pede o PIN: só diz o que é a linha, como em Banco e repasses hoje. Não lança venda; se for encomenda, ela entra no faturamento quando for lançada no PDV.
      </p>
    </Quadro>
  );
}

function Casar(props: Props & { credito: CreditoACasar }) {
  const { r, credito, aoFechar } = props;
  const p = usePin(apiConciliacao.pin);
  const envio = useDecisao(props, p);
  const [motivo, setMotivo] = useState('');
  const falta = credito.diferencaCentavos;
  const pronto = p.completo && !p.travado && (!falta || motivoServe(motivo));
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.casar(visto(r), { lancamentoId: credito.id, motivo: falta ? motivo.trim() : '', pin: p.pin }));
  };
  return (
    <Quadro titulo="Casar com este crédito?" resumo={resumoDe(r)} botao="Casar com o PIN" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <Pares>
        <Par rotulo="O crédito">{[emReais(credito.centavos), diaComSemana(credito.dia, r.hoje), `conta ${credito.conta}`, credito.texto].filter(Boolean).join(' · ')}</Par>
        {falta ? (
          <Par rotulo="Diferença">{falta > 0 ? `${emReais(falta)} a menos` : `${emReais(-falta)} a mais`} que o esperado: vira um ajuste, com o seu motivo.</Par>
        ) : (
          <Par rotulo="Diferença">Nenhuma: é o valor esperado.</Par>
        )}
      </Pares>
      {credito.dia.slice(0, 7) !== r.mes && <Faixa tom="info">O crédito é de {diaInteiro(credito.dia)}: o recebível passa para o mês em que o dinheiro caiu.</Faixa>}
      {falta !== 0 && <Motivo id="casar-motivo" rotulo="Por que o valor é diferente?" exemplo="Por exemplo: vieram dois repasses juntos; descontaram uma tarifa." valor={motivo} aoMudar={setMotivo} />}
      <BlocoDoPin p={p} id="casar-pin" oQue="Casar" aoConfirmar={enviar} />
      <p className={`text-xs ${texto2}`}>Nenhum dinheiro se move: o Regem só anota que este crédito é deste recebível. Dá para desfazer.</p>
    </Quadro>
  );
}

function Desfazer(props: Props & { item: Extract<ParaTirar, { que: 'decisao' }> }) {
  const { r, item, aoFechar } = props;
  const p = usePin(apiConciliacao.pin);
  const envio = useDecisao(props, p);
  const [motivo, setMotivo] = useState('');
  const pronto = motivoServe(motivo) && p.completo && !p.travado;
  const ajuste = item.tipo === 'ajuste';
  const enviar = () => {
    if (pronto) void envio.mandar(() => apiConciliacao.desfazer(visto(r), { tipo: item.tipo, id: item.id, motivo: motivo.trim(), pin: p.pin }));
  };
  return (
    <Quadro
      titulo={ajuste ? `Desfazer o ajuste de ${emReais(item.centavos)}?` : `Desfazer o casamento de ${emReais(Math.abs(item.centavos))}?`}
      resumo={resumoDe(r)}
      botao="Desfazer com o PIN"
      pronto={pronto}
      envio={envio}
      p={p}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <p>{item.texto}</p>
      <p>
        {ajuste
          ? 'O recebível volta a pedir você. O ajuste é estornado por um lançamento novo, nunca apagado; o histórico guarda os dois.'
          : 'O crédito volta para o extrato, sem dono, e o recebível volta ao que era. O histórico guarda os dois.'}
      </p>
      <Motivo id="desfazer-motivo" rotulo="Por que desfazer?" exemplo="Por exemplo: a 99 devolveu o valor." valor={motivo} aoMudar={setMotivo} />
      <BlocoDoPin p={p} id="desfazer-pin" oQue="Desfazer" aoConfirmar={enviar} />
    </Quadro>
  );
}

function Desmarcar(props: Props) {
  const { r, aoFechar } = props;
  const envio = useDecisao(props);
  return (
    <Quadro
      titulo="Desmarcar o Pix devolvido?"
      resumo={resumoDe(r)}
      botao="Desmarcar"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar(() => apiConciliacao.desmarcarGolpe(visto(r)))}
    >
      <p>Esta linha sai da conciliação, e o pedido continua na conta do Pix do cardápio. Para marcar de novo, use &quot;Marcar um Pix devolvido&quot;.</p>
    </Quadro>
  );
}

export function DialogoDoRecebivelAberto({ qual, ...props }: Props & { qual: DialogoDoRecebivel }) {
  switch (qual.tipo) {
    case 'aceitar':
      return <Aceitar {...props} />;
    case 'reconhecer':
      return <Reconhecer {...props} />;
    case 'nao_reconheco':
      return <NaoReconheco {...props} />;
    case 'contestar':
      return <Contestar {...props} />;
    case 'perguntar':
      return <Perguntar {...props} />;
    case 'classificar':
      return <Classificar {...props} />;
    case 'casar':
      return <Casar {...props} credito={qual.credito} />;
    case 'desfazer':
      return <Desfazer {...props} item={qual.item} />;
    case 'desmarcar':
      return <Desmarcar {...props} />;
  }
}
