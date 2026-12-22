'use client';

import { useRef, useState } from 'react';
import type { ResultadoDoEnvio } from '@/lib/api-admissao';
import { apiContrato, type EnvelopeDoContrato, type EnvioDoContrato, type GavetaDoContrato, type TipoDoEnvelope } from '@/lib/api-contrato';
import { toast } from '@/lib/toast';
import { abrirAbaDoPdf, baixar, extensaoDe, fecharAba, mostrarPdf, nomeDoArquivo } from './textos-do-contrato';

// AS AÇÕES DA GAVETA DO CONTRATO, num lugar só: uma por vez (o clique repetido não manda duas — a vez fica numa ref, fora do
// estado que demora a desenhar), toda ação com aviso, e depois de toda tentativa a gaveta relê o servidor e a gaveta da
// admissão também (`aoMudar`): a lista do que falta muda junto. A tela nunca decide se pode: manda, e o servidor responde.

/** O link (ou o lembrete) que não saiu pelo WhatsApp da loja: a gaveta mostra o motivo e o "Mandar pelo meu WhatsApp". */
export type EnvioQueNaoSaiu = { envId: string; resultado: ResultadoDoEnvio; waMe: string | null };

const oQue = (tipo: TipoDoEnvelope) => (tipo === 'termo_imagem' ? 'Termo' : 'Envelope');

export function useAcoesDoContrato(admissaoId: string, dados: GavetaDoContrato, aoMudar: () => void) {
  const [ocupado, setOcupado] = useState(false);
  const [naoSaiu, setNaoSaiu] = useState<EnvioQueNaoSaiu | null>(null);
  const vez = useRef(false);
  const quem = dados.pessoa.primeiroNome;
  const nome = dados.pessoa.nome ?? quem;

  /** Roda uma ação; `true` = deu certo. `mudou = false` para o que só lê (abrir o PDF, baixar a cópia). */
  async function rodar(passo: () => Promise<void>, falhou: string, mudou = true): Promise<boolean> {
    if (vez.current) return false;
    vez.current = true;
    setOcupado(true);
    let ok = false;
    try {
      await passo();
      ok = true;
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : falhou);
    } finally {
      vez.current = false;
      setOcupado(false);
      // Também depois da recusa: o 409 ("o envelope mudou") se resolve relendo.
      if (mudou || !ok) aoMudar();
    }
    return ok;
  }

  /** O resultado do link: o aviso e, se não saiu, a faixa com o motivo e o `wa.me`. */
  function anotarEnvio(r: EnvioDoContrato, saiu: string) {
    if (!r.envio) {
      toast.info('Este envelope já tinha sido mandado.');
      return;
    }
    if (r.envio === 'enviado') {
      setNaoSaiu(null);
      toast.success(saiu);
      return;
    }
    setNaoSaiu({ envId: r.envelope.id, resultado: r.envio, waMe: r.waMe });
    toast.info('O link não saiu pelo WhatsApp da loja. Veja o porquê na gaveta.');
  }

  const montar = (tipo: TipoDoEnvelope) =>
    rodar(async () => {
      const r = await apiContrato.montar(admissaoId, tipo);
      if (r.repetido) toast.info(`${oQue(tipo)} já estava montado.`);
      else if (r.envelope.modo === 'papel') toast.success(`${oQue(tipo)} montado. Imprima para assinar no papel.`);
      else toast.success(`${oQue(tipo)} montado. Confira os documentos e mande para assinar.`);
    }, 'Não deu para montar o envelope. Tente de novo.');

  /** Abre o PDF do envelope para ler (não marca nada). A aba abre no clique, antes da espera. */
  function abrirPdf(buscar: () => Promise<Blob>, arquivo: string, baixado: string) {
    if (vez.current) return;
    const aba = abrirAbaDoPdf();
    void rodar(
      async () => {
        let blob: Blob;
        try {
          blob = await buscar();
        } catch (e) {
          fecharAba(aba);
          throw e;
        }
        if (mostrarPdf(aba, blob, arquivo) === 'baixado') toast.info(baixado);
      },
      'Não deu para abrir o PDF. Tente de novo.',
      false,
    );
  }

  const lerPdf = (env: EnvelopeDoContrato) =>
    abrirPdf(() => apiContrato.pdf(admissaoId, env.id), nomeDoArquivo(env.tipo, nome, '', 'pdf'), 'O PDF foi baixado: abra para ler.');

  /** "Imprimir a ficha de entregas": só a tabela do uniforme, para quando a do envelope encher (nada muda no envelope). */
  const abrirFichaDoUniforme = (env: EnvelopeDoContrato) =>
    abrirPdf(() => apiContrato.fichaDoUniforme(admissaoId, env.id), nomeDoArquivo('ficha_uniforme', nome, '', 'pdf'), 'A ficha foi baixada: abra para imprimir.');

  /**
   * "Imprimir o envelope" e "Imprimir de novo": abre o PDF e marca impresso. Com um tipo no lugar do envelope (o vencido),
   * monta antes um envelope novo para o papel.
   */
  function imprimir(alvo: EnvelopeDoContrato | TipoDoEnvelope) {
    if (vez.current) return;
    const aba = abrirAbaDoPdf();
    void rodar(async () => {
      let env: EnvelopeDoContrato;
      let blob: Blob;
      try {
        env = typeof alvo === 'string' ? (await apiContrato.montar(admissaoId, alvo, 'papel')).envelope : alvo;
        blob = await apiContrato.pdf(admissaoId, env.id);
      } catch (e) {
        fecharAba(aba);
        throw e;
      }
      const feito = mostrarPdf(aba, blob, nomeDoArquivo(env.tipo, nome, '', 'pdf'));
      await apiContrato.impresso(admissaoId, env.id);
      toast.success(
        feito === 'aberto'
          ? 'Envelope aberto para imprimir. Depois das assinaturas, anexe a cópia aqui.'
          : 'O PDF foi baixado: abra e imprima. Depois das assinaturas, anexe a cópia aqui.',
      );
    }, 'Não deu para imprimir o envelope. Tente de novo.');
  }

  const anexar = (env: EnvelopeDoContrato, arquivo: File) =>
    rodar(async () => {
      await apiContrato.anexar(admissaoId, env.id, arquivo);
      toast.success(
        env.tipo === 'termo_imagem'
          ? 'Cópia do termo anexada. Guarde o papel na loja.'
          : 'Cópia anexada. Na lista do que falta, o contrato ficou feito. Guarde o papel na loja.',
      );
    }, 'Não deu para anexar a cópia. Tente de novo.');

  const cancelar = (env: EnvelopeDoContrato) =>
    rodar(async () => {
      await apiContrato.cancelar(admissaoId, env.id);
      setNaoSaiu(null);
      toast.success(`${oQue(env.tipo)} cancelado. Monte um novo quando quiser.`);
    }, 'Não deu para cancelar o envelope. Tente de novo.');

  const mandar = (env: EnvelopeDoContrato) =>
    rodar(async () => {
      anotarEnvio(await apiContrato.enviar(admissaoId, env.id), `Mandado para assinar. O link foi ao WhatsApp de ${quem}.`);
    }, 'Não deu para mandar para assinar. Tente de novo.');

  /** "Mandar de novo" (o vencido): monta um envelope novo e manda. Sem a internet ligada, ele nasce para o papel. */
  const mandarDeNovo = (tipo: TipoDoEnvelope) =>
    rodar(async () => {
      const { envelope } = await apiContrato.montar(admissaoId, tipo);
      if (envelope.modo !== 'eletronico') {
        toast.info('O envelope novo saiu para assinar no papel: a assinatura pela internet não está ligada agora.');
        return;
      }
      if (envelope.situacao !== 'rascunho') {
        // Alguém montou e mandou enquanto esta gaveta estava aberta: vale o que já está lá.
        toast.info('Já havia um envelope novo mandado para assinar.');
        return;
      }
      anotarEnvio(await apiContrato.enviar(admissaoId, envelope.id), `Mandado de novo. O link foi ao WhatsApp de ${quem}.`);
    }, 'Não deu para mandar de novo. Tente de novo.');

  const lembrar = (env: EnvelopeDoContrato) =>
    rodar(async () => {
      anotarEnvio(await apiContrato.lembrete(admissaoId, env.id), `Lembrete mandado ao WhatsApp de ${quem}.`);
    }, 'Não deu para mandar o lembrete. Tente de novo.');

  const conferir = (env: EnvelopeDoContrato) =>
    rodar(async () => {
      const { envelope } = await apiContrato.conferir(admissaoId, env.id);
      toast.success(envelope.situacao === 'enviado' ? 'Conferido agora: ainda falta assinar.' : 'Conferido agora.');
    }, 'Não deu para conferir agora. Tente de novo.');

  /** A cópia guardada: o papel assinado anexado ou o PDF assinado pela internet. */
  const baixarCopia = (env: EnvelopeDoContrato) =>
    rodar(
      async () => {
        const blob = await apiContrato.arquivo(admissaoId, env.id);
        baixar(blob, nomeDoArquivo(env.tipo, nome, '-assinado', extensaoDe(blob.type)));
      },
      'Não deu para baixar a cópia. Tente de novo.',
      false,
    );

  return { ocupado, naoSaiu, montar, lerPdf, abrirFichaDoUniforme, imprimir, anexar, cancelar, mandar, mandarDeNovo, lembrar, conferir, baixarCopia };
}

export type AcoesDoContrato = ReturnType<typeof useAcoesDoContrato>;
