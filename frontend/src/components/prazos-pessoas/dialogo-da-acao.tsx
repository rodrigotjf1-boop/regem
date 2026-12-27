'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import { DECISOES, diaCurto, type AcaoDaGaveta, type Feito, type GavetaDoPrazo, type PassoDoHistorico } from '@/lib/prazos-pessoas';
import { BlocoDoPin, usePin, type PinAberto } from '@/components/financeiro/contas/pin';
import { ACEITA_COMPROVANTE, CampoDoArquivo, CampoDoDia, diaCabe, OQueAcontece, QuadroDoEnvio, recusaDoComprovante } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// O DIÁLOGO DE CADA BOTÃO DA GAVETA: o servidor diz o título, o que vai acontecer, entre quais dias cabe e se pede o PIN; a tela pergunta e
// manda pela porta certa. O prazo que mudou no meio volta com o estado de agora, e nada é gravado.

/** O prazo mudou enquanto a pessoa olhava, ou não está mais na lista: o estado de agora, e a frase do servidor. */
export type AoMudar = (agora: GavetaDoPrazo | null, frase: string) => void;

/** `true`: era o "mudou no meio", e quem abriu já ficou sabendo. */
export function prazoMudou(e: ApiError, aoMudar: AoMudar): boolean {
  if (e.code !== 'PRAZO_MUDOU' && e.code !== 'PRAZO_NAO_ENCONTRADO') return false;
  aoMudar(doErro<{ gaveta: GavetaDoPrazo | null }>(e).gaveta ?? null, handleApiError(e, 'Este prazo mudou. Confira de novo.'));
  return true;
}

interface Props {
  acao: AcaoDaGaveta;
  prazo: GavetaDoPrazo;
  voltarPara: string;
  aoFechar: () => void;
  /** `saiDaLista` falso: sem gaveta para mostrar, mas o prazo volta a pedir na lista (as férias desfeitas). */
  aoGravar: (f: Feito, frase: string, saiDaLista: boolean) => void;
  aoMudar: AoMudar;
}

/** Qual rota grava cada botão. */
function gravar(acao: string, prazo: GavetaDoPrazo, d: { dia: string; pin: string; arquivo: File | null; pedido: string }): Promise<Feito> {
  const toque = { versao: prazo.versao, pedido: d.pedido };
  const comDia = d.dia ? { dia: d.dia } : {};
  if (acao === 'adiar') return apiPrazos.adiar(prazo.id, { ...toque, ate: d.dia });
  if (acao === 'nasceu') return apiPrazos.nasceu(prazo.id, { ...toque, dia: d.dia });
  if (acao === 'desfazer_ferias') return apiPrazos.desfazerFerias(prazo.id, toque);
  if (acao === 'paguei' && d.arquivo) return apiPrazos.pagamento(prazo.id, { ...toque, dia: d.dia, arquivo: d.arquivo });
  if (DECISOES.has(acao)) return apiPrazos.decidir(prazo.id, { ...toque, decisao: acao, ...comDia, pin: d.pin });
  return apiPrazos.anotar(prazo.id, { ...toque, acao, ...comDia });
}

function fraseDoFeito(acao: string, dia: string): string {
  if (acao === 'adiar') return `Até ${diaCurto(dia)}, este prazo não pede você.`;
  if (acao === 'renovar' || acao === 'renovou_a_tempo') return 'Renovação anotada.';
  if (acao === 'encerrar') return 'Encerramento anotado. O papel está pronto para imprimir.';
  if (acao === 'desfazer_ferias') return 'Férias desfeitas. Elas saíram da Escala.';
  if (acao === 'paguei') return 'Pagamento guardado, com o comprovante.';
  if (acao === 'nasceu') return 'Dia anotado. As datas foram refeitas.';
  return 'Anotado.';
}

function Corpo({ acao, prazo, voltarPara, aoFechar, aoGravar, aoMudar, p }: Props & { p?: PinAberto }) {
  const envio = useEnvio(p);
  const d = acao.dialogo;
  const [dia, setDia] = useState(d?.dia?.valor ?? '');
  const [arquivo, setArquivo] = useState<File | null>(null);
  if (!d) return null;
  const comArquivo = acao.chave === 'paguei';
  const pronto = (!d.dia || diaCabe(d.dia, dia)) && (!comArquivo || !!arquivo) && (!p || p.completo);
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      { acao: acao.chave, dia, versao: prazo.versao, arquivo: arquivo ? [arquivo.name, arquivo.size, arquivo.lastModified] : null },
      (pedido) => gravar(acao.chave, prazo, { dia, pin: p?.pin ?? '', arquivo, pedido }),
      (f) => aoGravar(f, fraseDoFeito(acao.chave, dia), acao.chave !== 'desfazer_ferias'),
      (e) => prazoMudou(e, aoMudar),
    );
  };
  return (
    <QuadroDoEnvio titulo={d.titulo} confirmar={d.confirmar} pronto={pronto} perigo={acao.chave === 'desfazer_ferias'} voltarPara={voltarPara} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={enviar}>
      <OQueAcontece d={d} foco={!!p || !d.dia} />
      {d.dia && <CampoDoDia id="prazo-dia" campo={d.dia} valor={dia} aoMudar={setDia} foco={!p} />}
      {comArquivo && (
        <CampoDoArquivo id="prazo-comprovante" rotulo="O comprovante" dica="Foto ou PDF, até 10 MB. Só o presidente abre." aceita={ACEITA_COMPROVANTE} arquivo={arquivo} recusa={recusaDoComprovante} aoEscolher={setArquivo} desligado={envio.enviando} />
      )}
      {p && <BlocoDoPin p={p} id="prazo-pin" oQue={d.confirmar} aoConfirmar={enviar} />}
    </QuadroDoEnvio>
  );
}
function ComPin(props: Props) {
  const p = usePin(apiPrazos.pin);
  return <Corpo {...props} p={p} />;
}
export function DialogoDaAcao(props: Props) {
  return props.acao.pin ? <ComPin {...props} /> : <Corpo {...props} />;
}

/** "Desfazer" no histórico: o que foi anotado sai, e o prazo volta a contar como antes. */
export function DialogoDeDesfazer({ passo, voltarPara, aoFechar, aoDesfazer }: { passo: PassoDoHistorico; voltarPara: string; aoFechar: () => void; aoDesfazer: (gaveta: GavetaDoPrazo | null) => void }) {
  const envio = useEnvio();
  const enviar = () =>
    void envio.mandar(
      { desfazer: passo.id },
      () => apiPrazos.desfazer(passo.id),
      (r) => aoDesfazer(r.gaveta),
    );
  return (
    <QuadroDoEnvio titulo="Desfazer esta anotação?" confirmar="Desfazer" pronto voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <div className="space-y-2 focus:outline-none" tabIndex={-1} data-foco-inicial>
        <p className="break-words font-semibold">{passo.texto}</p>
        <p>O prazo volta a contar como antes. As duas linhas ficam no histórico.</p>
      </div>
    </QuadroDoEnvio>
  );
}
