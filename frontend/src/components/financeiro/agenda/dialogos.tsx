'use client';

import { useId, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAgenda } from '@/lib/api-agenda-obrigacoes';
import {
  avisoDoContato,
  corpoDaBaixa,
  corpoDaFolha,
  corpoDoRecibo,
  faltaNaFolha,
  formularioDaFolha,
  frasesDeLancar,
  LETRAS_DA_PERGUNTA,
  LETRAS_DO_RECIBO,
  nomeComEscopo,
  PEDE_RELER,
  valorEscrito,
  type GuiaNaTela,
  type ObrigacaoAberta,
  type SaidaDaAgenda,
} from '@/lib/agenda-obrigacoes';
import { diaBr, emReais } from '@/lib/contas-a-pagar';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { AREA_DE_TEXTO, BOTAO_DO_PE, ComTelefone, Faixa, Marca, Par, Pares } from '../contas/pecas';
import { BlocoDoPin, usePin, type PinAberto } from '../contas/pin';
import { abrirOWhatsapp } from './abrir-whatsapp';
import { CampoDeArquivo, useArquivo } from './arquivo';

// AS AÇÕES DE UMA OBRIGAÇÃO, cada uma em diálogo (protótipo `mockups/regem-agenda-obrigacoes.html`): lançar e descartar a guia, dar baixa
// com o PIN e desfazer, juntar e tirar o recibo da declaração, informar o total da folha e perguntar ao contador. Nenhuma paga nem entrega
// declaração: quem paga é a pessoa, no aplicativo do banco, e quem entrega é o contador. O servidor confere tudo de novo na hora de gravar
// (o papel, a versão que a pessoa viu e o PIN).

export type DialogoAberto =
  | { qual: 'lancar' | 'descartar'; guia: GuiaNaTela }
  | { qual: 'folha' | 'baixa' | 'desfazer_baixa' | 'recibo' | 'desfazer_recibo' | 'perguntar' };

interface Props {
  o: ObrigacaoAberta;
  aoFechar: () => void;
  /** A obrigação mudou: com o que o servidor devolveu, ou `null` quando é só para ler de novo. */
  aoMudar: (s: SaidaDaAgenda | null) => void;
  /** O contato do contador se confirma nos ajustes, com o PIN. */
  aoAjustes: () => void;
}

/** O retrato do que o diálogo pode mudar: a versão é da obrigação, e a guia tem a dela. */
const retrato = (o: ObrigacaoAberta): string => JSON.stringify([o.versao, o.guia, o.oQueAconteceu.length]);

/** Manda a ação e trata cada resposta: deu certo, era do PIN, a obrigação mudou, ou a resposta não chegou. */
function useEnvio({ o, aoFechar, aoMudar }: Props, p?: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const relerEFechar = () => {
    aoMudar(null);
    aoFechar();
  };
  async function mandar<T extends SaidaDaAgenda>(chamar: () => Promise<T>, feito: (s: T) => void) {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      const s = await chamar();
      feito(s);
      aoMudar(s);
      aoFechar();
    } catch (e) {
      if (p?.tratarErro(e)) return;
      const code = e instanceof ApiError ? e.code : undefined;
      if (code && PEDE_RELER.has(code)) {
        toast.error(handleApiError(e, 'A obrigação mudou. Confira de novo.'), 9000);
        relerEFechar();
        return;
      }
      // Sem resposta não se sabe se gravou (V142): a obrigação é lida de novo antes de dizer que não deu.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        const agora = await apiAgenda.ver(o.id).catch((x) => (x instanceof ApiError && x.status === 404 ? 'saiu' : null));
        if (agora === 'saiu' || (agora && retrato(agora) !== retrato(o))) {
          toast.info('A resposta não chegou, mas a obrigação mudou. Veja como ela ficou.', 9000);
          relerEFechar();
          return;
        }
      }
      setErro(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  }
  return { enviando, erro, mandar };
}

/** O quadro de todo diálogo: qual obrigação, de onde e quanto no alto; "Voltar" e a ação no pé. */
export function Quadro({ titulo, resumo, botao, pronto, perigo = false, envio, p, aoFechar, aoEnviar, children }: {
  titulo: string;
  resumo?: string;
  botao: string;
  pronto: boolean;
  perigo?: boolean;
  envio: { enviando: boolean; erro: string };
  p?: PinAberto;
  aoFechar: () => void;
  aoEnviar: () => void;
  children: React.ReactNode;
}) {
  if (p?.criando)
    return (
      <GavetaDoPinDeAprovacao
        jaTem={false}
        aoFechar={() => p.setCriando(false)}
        aoSalvar={() => {
          p.setCriando(false);
          p.abrir();
        }}
      />
    );
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.semPin ? (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => p.setCriando(true)}>
              Criar o PIN de aprovação
            </Button>
          ) : (
            <Button type="button" variant={perigo ? 'destructive' : 'default'} className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={aoEnviar}>
              {envio.enviando ? 'Um instante…' : botao}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {resumo && <p className="break-words font-semibold">{resumo}</p>}
        {children}
        {envio.erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {envio.erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}

const resumoDa = (o: ObrigacaoAberta): string => [nomeComEscopo(o), o.semValor === 'declaracao' ? '' : valorEscrito(o)].filter(Boolean).join(' · ');
const resumoDaGuia = (o: ObrigacaoAberta, g: GuiaNaTela): string =>
  [nomeComEscopo(o), g.valorCentavos !== null ? emReais(g.valorCentavos) : 'sem o valor', g.vencimento ? `vence ${diaBr(g.vencimento)}` : ''].filter(Boolean).join(' · ');
/** O dia de hoje da loja: o do servidor quando a página abriu, ou o de agora, se ela ficou aberta depois da meia-noite. */
const hojeDa = (o: ObrigacaoAberta): string => (hojeNaLoja() > o.hoje ? hojeNaLoja() : o.hoje);

function CampoDoDia({ id, rotulo, valor, hoje, aoMudar }: { id: string; rotulo: string; valor: string; hoje: string; aoMudar: (v: string) => void }) {
  const passou = valor > hoje;
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{rotulo}</Label>
      <Input id={id} type="date" value={valor} max={hoje} onChange={(e) => aoMudar(e.target.value)} className="max-w-52" aria-describedby={passou ? `${id}-dica` : undefined} />
      {passou && (
        <p id={`${id}-dica`} className="text-xs">
          O dia não pode ser depois de hoje.
        </p>
      )}
    </div>
  );
}

function Lancar(props: Props & { guia: GuiaNaTela }) {
  const { o, guia: g, aoFechar } = props;
  const id = useId();
  const p = usePin(apiAgenda.pin);
  const envio = useEnvio(props, p);
  const [confirmou, setConfirmou] = useState(false);
  const pedeContador = g.acoes.includes('lancar_com_o_contador');
  const pronto = p.completo && !p.travado && !!g.id && !!g.versao && (!pedeContador || confirmou);
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiAgenda.lancarGuia(g.id as string, { contadorConfirmou: pedeContador && confirmou, versao: g.versao as string, pin: p.pin }),
      (s) => toast.success(s.conta?.jaEstava ? 'Esta conta já estava em Contas a pagar. A guia ficou ligada a ela.' : 'Lançada. Os avisos de vencimento estão ligados.', 7000),
    );
  };
  return (
    <Quadro titulo="Lançar a guia?" resumo={resumoDaGuia(o, g)} botao="Lançar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      {pedeContador && (
        <>
          <Faixa tom="aviso" titulo={g.titulo}>
            {g.texto}
          </Faixa>
          <Marca id={`${id}-contador`} marcada={confirmou} aoMudar={setConfirmou}>
            Falei com o contador, e ele confirmou esta guia.
          </Marca>
        </>
      )}
      <ul className="list-disc space-y-1 pl-5">
        {frasesDeLancar(o.data.ultimoDiaSeguro?.texto ?? null).map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Lançar a guia" aoConfirmar={enviar} />
    </Quadro>
  );
}

function Descartar(props: Props & { guia: GuiaNaTela }) {
  const { o, guia: g, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Descartar esta guia?"
      resumo={resumoDaGuia(o, g)}
      botao="Descartar"
      pronto={!!g.id && !!g.versao}
      perigo
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiAgenda.descartarGuia(g.id as string, g.versao as string),
          () => toast.success('Guia descartada: não virou conta.'),
        )
      }
    >
      <p>Ela sai da agenda, e nada vai para Contas a pagar. Mandada de novo, volta a aparecer aqui.</p>
    </Quadro>
  );
}

function DarBaixa(props: Props) {
  const { o, aoFechar } = props;
  const id = useId();
  const p = usePin(apiAgenda.pin);
  const envio = useEnvio(props, p);
  const hoje = hojeDa(o);
  const [pagoEm, setPagoEm] = useState(hoje);
  const [valor, setValor] = useState('');
  const comprovante = useArquivo();
  const pronto = p.completo && !p.travado && !!pagoEm && pagoEm <= hoje;
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      async () => apiAgenda.darBaixa(o.id, corpoDaBaixa({ pagoEm, valor, comprovanteRef: await comprovante.guardar() }, o.versao, p.pin)),
      () => toast.success('Baixa feita, com o seu PIN.'),
    );
  };
  return (
    <Quadro titulo="Dar baixa com o PIN" resumo={resumoDa(o)} botao="Dar a baixa" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <p>Com o PIN, você declara que já pagou. O Regem anota o dia e o seu nome, e o caixa para de contar com esta saída.</p>
      <CampoDoDia id={`${id}-dia`} rotulo="Pago em" valor={pagoEm} hoje={hoje} aoMudar={setPagoEm} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-valor`}>Quanto foi pago (opcional)</Label>
        <InputMoeda id={`${id}-valor`} value={valor} onChange={setValor} className="max-w-52" />
      </div>
      <CampoDeArquivo rotulo="Juntar o comprovante (opcional)" arquivo={comprovante.arquivo} aoMudar={comprovante.setArquivo} desligado={envio.enviando} />
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Dar baixa" aoConfirmar={enviar} />
    </Quadro>
  );
}

function DesfazerBaixa(props: Props) {
  const { o, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Desfazer a baixa?"
      resumo={resumoDa(o)}
      botao="Desfazer a baixa"
      pronto
      perigo
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiAgenda.desfazerBaixa(o.id, o.versao),
          () => toast.success('Baixa desfeita. A obrigação voltou para a agenda.'),
        )
      }
    >
      <p>A obrigação volta para a agenda, com o vencimento de {diaBr(o.vence)}, e o caixa volta a contar com ela. Use quando a baixa foi dada por engano.</p>
    </Quadro>
  );
}

function JuntarRecibo(props: Props) {
  const { o, aoFechar } = props;
  const id = useId();
  const envio = useEnvio(props);
  const hoje = hojeDa(o);
  const [entregueEm, setEntregueEm] = useState(hoje);
  const [recibo, setRecibo] = useState('');
  const arquivo = useArquivo();
  const temProva = !!recibo.trim() || !!arquivo.arquivo;
  const pronto = temProva && !!entregueEm && entregueEm <= hoje;
  return (
    <Quadro
      titulo="Juntar o recibo"
      resumo={resumoDa(o)}
      botao="Juntar o recibo"
      pronto={pronto}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          async () => apiAgenda.juntarRecibo(o.id, corpoDoRecibo({ entregueEm, recibo, reciboRef: await arquivo.guardar() }, o.versao)),
          () => toast.success('Recibo guardado. A declaração ficou como entregue.'),
        )
      }
    >
      <p>É o recibo que o contador mandou depois de entregar a declaração. Diga o número dele ou junte o arquivo: um dos dois basta.</p>
      <CampoDoDia id={`${id}-dia`} rotulo="Entregue em" valor={entregueEm} hoje={hoje} aoMudar={setEntregueEm} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-numero`}>Número do recibo</Label>
        <Input id={`${id}-numero`} value={recibo} maxLength={LETRAS_DO_RECIBO} autoComplete="off" onChange={(e) => setRecibo(e.target.value)} />
      </div>
      <CampoDeArquivo rotulo="O recibo, em foto ou PDF" arquivo={arquivo.arquivo} aoMudar={arquivo.setArquivo} desligado={envio.enviando} />
    </Quadro>
  );
}

function TirarRecibo(props: Props) {
  const { o, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Tirar o recibo?"
      resumo={resumoDa(o)}
      botao="Tirar o recibo"
      pronto
      perigo
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiAgenda.desfazerRecibo(o.id, o.versao),
          () => toast.success('Recibo tirado. A declaração voltou para a agenda.'),
        )
      }
    >
      <p>A declaração volta para a agenda como não entregue, com o prazo de {diaBr(o.vence)}. Use quando o recibo era de outra declaração.</p>
    </Quadro>
  );
}

function TotalDaFolha(props: Props) {
  const { o, aoFechar } = props;
  const id = useId();
  const envio = useEnvio(props);
  const antes = o.folha ?? { liquidaCentavos: null, brutaCentavos: null, soOTotal: false };
  const [f, setF] = useState(() => formularioDaFolha(antes));
  const corpo = corpoDaFolha(f, antes, o.versao);
  const mudou = Object.keys(corpo).length > 1;
  const falta = faltaNaFolha(f, antes.soOTotal);
  return (
    <Quadro
      titulo={antes.soOTotal ? 'O total do 13º' : 'O total da folha'}
      resumo={nomeComEscopo(o)}
      botao="Salvar"
      pronto={mudou && !falta}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiAgenda.informarFolha(o.id, corpo),
          () => toast.success('Total guardado. O caixa e os avisos já contam com ele.'),
        )
      }
    >
      <p>É o número que o contador manda com os holerites. O Regem não calcula a folha de ninguém.</p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-liquida`}>{antes.soOTotal ? 'O total que a loja paga' : 'O que cai na conta das pessoas'}</Label>
        <InputMoeda id={`${id}-liquida`} value={f.liquida} onChange={(liquida) => setF((a) => ({ ...a, liquida }))} className="max-w-52" descritoPor={`${id}-liquida-dica`} />
        <p id={`${id}-liquida-dica`} className={`text-xs ${texto2}`}>
          É o que sai do caixa no dia do pagamento.
        </p>
      </div>
      {!antes.soOTotal && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-bruta`}>O total bruto da folha</Label>
          <InputMoeda id={`${id}-bruta`} value={f.bruta} onChange={(bruta) => setF((a) => ({ ...a, bruta }))} className="max-w-52" descritoPor={`${id}-bruta-dica`} />
          <p id={`${id}-bruta-dica`} className={`text-xs ${texto2}`}>
            Serve para a conta do FGTS e para quanto guardar por mês para o 13º.
          </p>
        </div>
      )}
      {falta && <p className={`text-xs ${texto2}`}>{falta}</p>}
    </Quadro>
  );
}

function Perguntar(props: Props) {
  const { o, aoFechar, aoAjustes } = props;
  const id = useId();
  const envio = useEnvio(props);
  const pergunta = o.pergunta;
  const [texto, setTexto] = useState(pergunta?.texto ?? '');
  const janela = o.quemFaz === 'janela';
  const aviso = pergunta ? avisoDoContato(pergunta.contato) : null;
  // Sem o número, ou com ele mudado por fora, nada sai daqui: o contato se confirma nos ajustes, com o PIN.
  const parada = !pergunta || pergunta.contato === 'mudou' || pergunta.contato === 'falta';
  const peloRegem = !parada && pergunta.peloRegem;
  const abrirOMeu = () =>
    envio.mandar(
      () => abrirOWhatsapp(() => apiAgenda.perguntar(o.id, texto.trim())),
      () => toast.success('O texto está pronto no WhatsApp. Falta você enviar.', 7000),
    );
  // A mensagem que foi não se manda de novo: nem no segundo toque, nem quando só a anotação falhou.
  const mandarPelaLoja = (marca: string) =>
    envio.mandar(
      () => apiAgenda.mandarPergunta(o.id, texto.trim(), marca),
      (s) => {
        if (s.repetido) toast.info('Esta pergunta acabou de sair. Não mandei de novo.', 7000);
        else if (!s.anotada) toast.info('A pergunta foi, mas não consegui anotar na agenda. Não mande de novo.', 12000);
        else toast.success(`A pergunta foi para ${s.para ?? 'o contador'}, pelo WhatsApp da loja.`, 7000);
      },
    );
  return (
    <Quadro
      titulo={janela ? 'As perguntas para o contador' : 'Perguntar ao contador'}
      resumo={resumoDa(o)}
      botao={parada ? 'Ir aos ajustes' : peloRegem ? 'Mandar ao contador' : 'Abrir o WhatsApp'}
      pronto={parada || !!texto.trim()}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => {
        if (parada) {
          aoFechar();
          aoAjustes();
        } else void (peloRegem ? mandarPelaLoja(pergunta.marca) : abrirOMeu());
      }}
    >
      {janela && <p>A escolha é sua com o contador. O Regem leva as perguntas e não escolhe.</p>}
      {aviso && (
        <Faixa tom={aviso.tom} titulo={aviso.titulo}>
          {aviso.texto}
        </Faixa>
      )}
      {pergunta && !parada && (
        <>
          <Pares>
            <Par rotulo="Para">
              {pergunta.para ?? 'Contador'}
              {pergunta.numero && (
                <span className="block font-semibold">
                  <ComTelefone texto={pergunta.numero} />
                </span>
              )}
            </Par>
            <Par rotulo="Por onde">{peloRegem ? 'Pelo WhatsApp da loja. O Regem manda agora, com o texto abaixo.' : 'Pelo seu WhatsApp, com o texto pronto. Quem envia é você.'}</Par>
          </Pares>
          <div className="space-y-1">
            <Label htmlFor={`${id}-texto`}>A mensagem</Label>
            <textarea
              id={`${id}-texto`}
              value={texto}
              maxLength={LETRAS_DA_PERGUNTA}
              rows={janela ? 9 : 5}
              onChange={(e) => setTexto(e.target.value)}
              className={AREA_DE_TEXTO}
              aria-describedby={`${id}-texto-dica`}
            />
            <p id={`${id}-texto-dica`} className={`text-xs ${texto2}`}>
              {texto.length} de {LETRAS_DA_PERGUNTA} letras. Quando a guia chegar, mande em &quot;Enviar a guia&quot;: o Regem confere com a agenda antes de lançar.
            </p>
          </div>
          {peloRegem && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={!texto.trim() || envio.enviando} onClick={() => void abrirOMeu()}>
              Mandar do meu WhatsApp
            </Button>
          )}
        </>
      )}
    </Quadro>
  );
}

export function DialogoDaAgenda({ aberto, ...props }: Props & { aberto: DialogoAberto }) {
  switch (aberto.qual) {
    case 'lancar':
      return <Lancar {...props} guia={aberto.guia} />;
    case 'descartar':
      return <Descartar {...props} guia={aberto.guia} />;
    case 'folha':
      return <TotalDaFolha {...props} />;
    case 'baixa':
      return <DarBaixa {...props} />;
    case 'desfazer_baixa':
      return <DesfazerBaixa {...props} />;
    case 'recibo':
      return <JuntarRecibo {...props} />;
    case 'desfazer_recibo':
      return <TirarRecibo {...props} />;
    case 'perguntar':
      return <Perguntar {...props} />;
  }
}
