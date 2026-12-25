'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import {
  depoisDeLancar,
  diaBr,
  diaCurto,
  emReais,
  MOTIVO_MAXIMO,
  MOTIVO_MINIMO,
  MOTIVOS_DO_DESCARTE,
  PEDE_RELER,
  resumoDaConta,
  type AcaoDaConta,
  type ContaAberta,
  type Nomeado,
  type SaidaDaConta,
} from '@/lib/contas-a-pagar';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { ImageUpload } from '@/components/ui/image-upload';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { GavetaDoPinDeAprovacao } from '@/components/mister/pin-de-aprovacao';
import { AREA_DE_TEXTO, BOTAO_DO_PE, ComTelefone, Faixa, Marca, Par, Pares } from './pecas';
import { BlocoDoPin, usePin, type PinAberto } from './pin';

// AS AÇÕES DE UMA CONTA, cada uma em diálogo (protótipo `mockups/regem-contas-a-pagar.html`): lançar, liberar a segurada, descartar,
// "Já paguei", dar baixa pelo extrato ou com o PIN, e desfazer. Nenhuma paga: quem paga é a pessoa, no aplicativo do banco. O servidor
// confere tudo de novo (o papel, a versão da conta que a pessoa viu, quem recebe e o PIN) na hora de gravar.

interface Props {
  conta: ContaAberta;
  categorias: readonly Nomeado[];
  aoFechar: () => void;
  /** A conta mudou: com o que o servidor devolveu, ou `null` quando é só para ler de novo. */
  aoMudar: (s: SaidaDaConta | null) => void;
}

/** Manda a ação e trata cada resposta: deu certo, era do PIN, a conta mudou, ou a resposta não chegou. */
function useEnvio({ conta, aoFechar, aoMudar }: Props, p?: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const relerEFechar = () => {
    aoMudar(null);
    aoFechar();
  };
  const mandar = async (chamar: () => Promise<SaidaDaConta>, feito: (s: SaidaDaConta) => void) => {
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
        toast.error(handleApiError(e, 'A conta mudou. Confira de novo.'), 9000);
        relerEFechar();
        return;
      }
      // Sem resposta não se sabe se gravou (V142): a conta é lida de novo antes de dizer que não deu.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        const agora = await apiContas.ver(conta.id).catch((x) => (x instanceof ApiError && x.status === 404 ? 'saiu' : null));
        if (agora === 'saiu' || (agora && agora.versao !== conta.versao)) {
          toast.info('A resposta não chegou, mas a conta mudou. Veja como ela ficou.', 9000);
          relerEFechar();
          return;
        }
      }
      setErro(handleApiError(e, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

/** O quadro de todo diálogo: quem, onde e quanto no alto; "Voltar" e a ação no pé. */
function Quadro({
  titulo,
  conta,
  botao,
  pronto,
  perigo = false,
  envio,
  p,
  aoFechar,
  aoEnviar,
  children,
}: {
  titulo: string;
  conta: ContaAberta;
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
        <p className="break-words font-semibold">{resumoDaConta(conta)}</p>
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

const SEM_VALOR = 'Falta o valor desta conta. Descarte e lance à mão, com o valor do papel.';

function Lancar(props: Props) {
  const { conta, categorias, aoFechar } = props;
  const p = usePin(apiContas.pin);
  const envio = useEnvio(props, p);
  const [categoria, setCategoria] = useState(categorias.some((c) => c.id === conta.categoria) ? conta.categoria : '');
  const cadastra = !!conta.lancar?.cadastra;
  const pronto = p.completo && !p.travado && !!categoria && !conta.lancar?.semValor;
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiContas.lancar(conta.id, { categoria, cadastrarFornecedor: cadastra, versao: conta.versao, pin: p.pin }),
      (s) => {
        const d = depoisDeLancar(s);
        if (d.tom === 'ok') toast.success(d.texto);
        else toast.info(d.texto, 9000);
      },
    );
  };
  return (
    <Quadro titulo={cadastra ? 'Cadastrar o fornecedor e lançar?' : 'Lançar nas contas a pagar?'} conta={conta} botao={cadastra ? 'Cadastrar e lançar' : 'Lançar'} pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      {conta.lancar?.semValor && <Faixa tom="aviso">{SEM_VALOR}</Faixa>}
      <ul className="list-disc space-y-1 pl-5">
        <li>{conta.vencimento ? `Entra em Contas a pagar, com o vencimento ${diaBr(conta.vencimento)}. O Mister avisa perto do vencimento.` : 'Entra em Contas a pagar, sem o vencimento: o Mister não tem quando avisar.'}</li>
        <li>Lançar não paga: quem paga é você, no aplicativo do banco.</li>
        {cadastra && <li>O fornecedor entra no cadastro com o nome e o CNPJ desta cobrança. Como ele recebe, você preenche em Cadastros › Fornecedores.</li>}
      </ul>
      <div className="space-y-1">
        <Label htmlFor="lancar-categoria">Categoria</Label>
        <Select id="lancar-categoria" value={categoria} onChange={(e) => setCategoria(e.target.value)}>
          <option value="">Escolha</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </Select>
      </div>
      <BlocoDoPin p={p} id="lancar-pin" oQue="Lançar" aoConfirmar={enviar} />
    </Quadro>
  );
}

function Liberar(props: Props) {
  const { conta, aoFechar } = props;
  const p = usePin(apiContas.pin);
  const envio = useEnvio(props, p);
  const [liguei, setLiguei] = useState(false);
  const [motivo, setMotivo] = useState('');
  const l = conta.liberar;
  const curto = motivo.trim().length < MOTIVO_MINIMO;
  const pronto = p.completo && !p.travado && liguei && !curto && !l?.semValor;
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiContas.liberar(conta.id, { motivo: motivo.trim(), versao: conta.versao, pin: p.pin }),
      () => toast.success('Liberada e lançada. O cadastro não mudou.'),
    );
  };
  return (
    <Quadro titulo="Liberar a conta segurada?" conta={conta} botao="Liberar e lançar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      {l?.semValor && <Faixa tom="aviso">{SEM_VALOR}</Faixa>}
      <Faixa tom="critico" titulo="Por que ela está segurada">
        <ul className="mt-1 list-disc space-y-1 pl-5">
          {conta.porQueSegurei.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </Faixa>
      <p>
        {l?.temCadastro
          ? 'O "sim" vale só para este boleto. O cadastro do fornecedor continua como está: para mudar a conta dele, é em Cadastros › Fornecedores.'
          : 'O "sim" vale só para esta cobrança. O cadastro não muda.'}
      </p>
      <Marca id="liberar-liguei" marcada={liguei} aoMudar={setLiguei}>
        <ComTelefone texto={l?.marca ?? 'Conferi esta cobrança com quem cobra'} />
      </Marca>
      <div className="space-y-1">
        <Label htmlFor="liberar-motivo">O motivo</Label>
        <textarea id="liberar-motivo" rows={3} maxLength={MOTIVO_MAXIMO} value={motivo} onChange={(e) => setMotivo(e.target.value)} aria-describedby="liberar-motivo-dica" className={AREA_DE_TEXTO} />
        <p id="liberar-motivo-dica" className={`text-xs ${texto2}`}>
          {motivo && curto ? `Escreva pelo menos ${MOTIVO_MINIMO} letras.` : 'Fica anotado na conta, com o seu nome e a hora.'}
        </p>
      </div>
      <BlocoDoPin p={p} id="liberar-pin" oQue="Liberar" aoConfirmar={enviar} />
    </Quadro>
  );
}

function BaixaPeloExtrato(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  const a = conta.pagamento.achado;
  if (!a) return null;
  const enviar = () =>
    void envio.mandar(
      () => apiContas.baixaPeloExtrato(conta.id, { linhaId: a.linhaId, versao: conta.versao }),
      () => toast.success('Baixa dada pelo extrato.'),
    );
  return (
    <Quadro titulo="Dar baixa pelo extrato?" conta={conta} botao="Dar a baixa" pronto envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Pares>
        <Par rotulo="No extrato">{a.descricao}</Par>
        <Par rotulo="Dia">{diaBr(a.dia)}</Par>
        <Par rotulo="Valor">{emReais(a.valorCentavos)}</Par>
      </Pares>
      <p>O valor e o dia batem com a conta. A linha do extrato fica guardada como a prova da baixa.</p>
      <p>Se não for este pagamento, volte e use &quot;Dar baixa com o PIN&quot;.</p>
    </Quadro>
  );
}

function BaixaComPin(props: Props) {
  const { conta, aoFechar } = props;
  const p = usePin(apiContas.pin);
  const envio = useEnvio(props, p);
  const hoje = hojeNaLoja();
  const [pagoEm, setPagoEm] = useState(hoje);
  const [comprovante, setComprovante] = useState('');
  // Uma por diálogo aberto: mandar de novo depois de a resposta se perder não dá a baixa duas vezes (V149).
  const chave = useRef(uuid()).current;
  const { achado, extratoAte } = conta.pagamento;
  const pronto = p.completo && !p.travado && !!pagoEm && pagoEm <= hoje;
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiContas.baixaComPin(conta.id, { chave, pagoEm, comprovante, versao: conta.versao, pin: p.pin }),
      () => toast.success('Baixa dada, com o seu PIN.'),
    );
  };
  return (
    <Quadro titulo="Dar baixa com o PIN" conta={conta} botao="Dar a baixa" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <p>
        {achado
          ? `Achei um pagamento deste valor no extrato, em ${diaCurto(achado.dia)}. Se for ele, volte e use "Dar baixa pelo extrato".`
          : extratoAte
            ? `Não achei este pagamento no extrato, que foi importado até ${diaBr(extratoAte)}.`
            : 'Não há extrato importado em Banco e repasses.'}{' '}
        Com o PIN, você declara que pagou.
      </p>
      {conta.faltaCentavos != null && <p className="font-semibold">A baixa é do que falta: {emReais(conta.faltaCentavos)}.</p>}
      <div className="space-y-1">
        <Label htmlFor="baixa-dia">Pago em</Label>
        <Input id="baixa-dia" type="date" value={pagoEm} max={hoje} onChange={(e) => setPagoEm(e.target.value)} className="max-w-52" aria-describedby={pagoEm > hoje ? 'baixa-dia-dica' : undefined} />
        {pagoEm > hoje && (
          <p id="baixa-dia-dica" className="text-xs">
            O dia do pagamento não pode ser depois de hoje.
          </p>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor="baixa-comprovante">Juntar a foto do comprovante (opcional)</Label>
        <ImageUpload id="baixa-comprovante" value={comprovante} onChange={setComprovante} alt="A foto do comprovante" />
      </div>
      <BlocoDoPin p={p} id="baixa-pin" oQue="Dar baixa sem o extrato" aoConfirmar={enviar} />
    </Quadro>
  );
}

function JaPaguei(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Anotar que você já pagou?"
      conta={conta}
      botao="Já paguei"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiContas.jaPaguei(conta.id, conta.versao),
          () => toast.success('Anotado: esperando o comprovante.'),
        )
      }
    >
      <p>A conta para de avisar e fica em &quot;Esperando o comprovante&quot;. Ainda não é a baixa.</p>
      <p>Quando o pagamento aparecer no extrato, um toque fecha a conta. Sem o extrato, a baixa é com o PIN.</p>
    </Quadro>
  );
}

function DesfazerJaPaguei(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo={'Desfazer o "já paguei"?'}
      conta={conta}
      botao="Desfazer"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiContas.desfazerJaPaguei(conta.id, conta.versao),
          () => toast.success('Desfeito: a conta voltou a avisar.'),
        )
      }
    >
      <p>A conta volta a avisar no vencimento, e a busca no extrato para.</p>
    </Quadro>
  );
}

function DesfazerLancamento(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Desfazer o lançamento?"
      conta={conta}
      botao="Desfazer"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiContas.desfazerLancamento(conta.id, conta.versao),
          () => toast.success('Lançamento desfeito: a conta saiu da lista.'),
        )
      }
    >
      <p>A conta sai da lista e para de avisar. Fica no histórico, com o seu nome. Use quando foi lançada por engano ou em dobro.</p>
      {conta.corta && (
        <Faixa tom="aviso" titulo="Esta conta corta a loja">
          Se ela ainda não foi paga, o Mister volta a perguntar por ela no mês.
        </Faixa>
      )}
    </Quadro>
  );
}

function DesfazerBaixa(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  return (
    <Quadro
      titulo="Desfazer a baixa?"
      conta={conta}
      botao="Desfazer a baixa"
      pronto
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiContas.desfazerBaixa(conta.id, conta.versao),
          () => toast.success('Baixa desfeita: a conta voltou para a lista.'),
        )
      }
    >
      <p>
        A conta volta para a lista{conta.vencimento ? `, com o vencimento de ${diaBr(conta.vencimento)}` : ''}, e o fluxo de caixa volta a contar com ela. Use quando a baixa foi dada por engano.
      </p>
    </Quadro>
  );
}

function Descartar(props: Props) {
  const { conta, aoFechar } = props;
  const envio = useEnvio(props);
  const golpe = conta.ehDeOrgao && conta.situacao === 'segurada';
  const [motivo, setMotivo] = useState(golpe ? 'golpe' : '');
  return (
    <Quadro
      titulo="Descartar esta cobrança?"
      conta={conta}
      botao="Descartar"
      pronto={!!motivo}
      perigo
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiContas.descartar(conta.id, { motivo, versao: conta.versao }),
          () => toast.success('Descartada: não virou conta.'),
        )
      }
    >
      <p>Ela sai da lista e não vira conta. Fica guardada, com o motivo, para o caso de a mesma cobrança aparecer de novo.</p>
      <div className="space-y-1">
        <Label htmlFor="descartar-motivo">Por quê</Label>
        <Select id="descartar-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
          <option value="">Escolha</option>
          {MOTIVOS_DO_DESCARTE.map((m) => (
            <option key={m.v} value={m.v}>
              {m.rotulo}
            </option>
          ))}
        </Select>
      </div>
    </Quadro>
  );
}

/** As ações com diálogo ("Avisar o presidente" não tem: é um toque). */
export type AcaoComDialogo = Exclude<AcaoDaConta, 'avisar_presidente'>;
const DIALOGOS: Record<AcaoComDialogo, (p: Props) => React.ReactNode> = {
  lancar: Lancar,
  liberar: Liberar,
  descartar: Descartar,
  desfazer_lancamento: DesfazerLancamento,
  ja_paguei: JaPaguei,
  desfazer_ja_paguei: DesfazerJaPaguei,
  baixa_pelo_extrato: BaixaPeloExtrato,
  baixa_com_pin: BaixaComPin,
  desfazer_baixa: DesfazerBaixa,
};

export function DialogoDaConta({ acao, ...props }: Props & { acao: AcaoComDialogo }) {
  const Conteudo = DIALOGOS[acao] as React.ComponentType<Props>;
  return <Conteudo {...props} />;
}
