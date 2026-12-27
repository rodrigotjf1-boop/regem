'use client';

import { useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { apiDados } from '@/lib/api-dados-da-loja';
import { confirmouEscrevendo, type Fecho, type LinkDaCopia, type MensagemAPessoa, type PedidoAberto } from '@/lib/dados-da-loja';
import { ACEITA_DA_FOTO, FOTO_NAO_ABRIU, pareceFoto } from '@/lib/foto-para-mandar';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { ehPdf, novaFoto } from '@/components/vencimentos/leitor/fotos';
import { Campo, CampoDoDia, copiar, diaCabe, Escolhas, EscrevaParaConfirmar, ligado, ParesDe, Quadro, useEnvio, type Alvo, type DoDialogo } from './pecas';

// O QUE SÓ O PRESIDENTE E O C&O FAZEM num pedido de dados (CD-2, CD-7 e CD-10): apagar, entregar a cópia, avisar do cashback, responder, encerrar e dizer
// a quem a gravação foi entregue. O que não tem volta pede a frase com o número do pedido e o PIN de aprovação.

/** O recado que não saiu sozinho: a pessoa copia o texto, ou abre a conversa com ele escrito. */
function RecadoPorConta({ titulo, feito, recado, aoFechar }: { titulo: string; feito: string; recado: MensagemAPessoa; aoFechar: () => void }) {
  const id = 'dados-recado';
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {recado.waMe && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => window.open(recado.waMe as string, '_blank', 'noopener,noreferrer')}>
              Abrir o WhatsApp
            </Button>
          )}
          <Button type="button" className={BOTAO_DO_PE} data-foco-inicial onClick={() => void copiar(recado.texto, 'Texto copiado.')}>
            Copiar o texto
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <Faixa tom="ok" titulo={feito} aoVivo>
          {recado.foi === null ? 'Não sei se a mensagem chegou. Veja na conversa antes de mandar de novo.' : 'A mensagem não foi sozinha. Mande de onde a pessoa falou com você.'}
        </Faixa>
        <Campo id={id} rotulo="A mensagem">
          <textarea id={id} className={AREA_DE_TEXTO} rows={9} readOnly value={recado.texto} />
        </Campo>
      </div>
    </Dialogo>
  );
}

export function DialogoApagar({ alvo, aberto, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; aberto: PedidoAberto }) {
  const p = usePin(apiDados.pin);
  const envio = useEnvio({ aoFechar, aoMudar }, p);
  const [escrito, setEscrito] = useState('');
  const [recado, setRecado] = useState<MensagemAPessoa | null>(null);
  // O que a pessoa viu ao abrir é o que ela confirma: a contagem não muda debaixo da mão dela.
  const [visto] = useState({ itens: aberto.tem.itens, contagem: aberto.contagem ?? {}, depois: aberto.textos.depois });
  if (recado) return <RecadoPorConta titulo="A resposta à pessoa" feito="Apagado. A prova ficou guardada." recado={recado} aoFechar={aoFechar} />;

  const pronto = confirmouEscrevendo('apagar', alvo.numero, escrito) && p.completo && !p.travado;
  const apagar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.apagar(alvo.id, { versao: alvo.versao, visto: visto.contagem, escrito, pin: p.pin }),
      (r) => {
        aoMudar();
        if (r.resposta.foi !== true) return setRecado(r.resposta);
        toast.success('Apagado. A resposta foi, e a prova ficou guardada.');
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Apagar os dados" botao="Apagar" perigo pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={apagar}>
      <p>
        <b>{aberto.titulo}</b>. {aberto.oPedido[0]?.valor}.
      </p>
      <ParesDe linhas={visto.itens.map((i) => ({ rotulo: i.titulo, valor: i.destino, nota: i.detalhe }))} />
      <p className="font-semibold">Não tem volta. {visto.depois}</p>
      <EscrevaParaConfirmar id="dados-apagar" verbo="apagar" para="apagar" numero={alvo.numero} valor={escrito} aoMudar={setEscrito} aoEnviar={apagar} />
      <BlocoDoPin p={p} id="dados-apagar-pin" oQue="Apagar os dados" aoConfirmar={apagar} />
    </Quadro>
  );
}

export function DialogoCashback({ alvo, nome, texto: pronta, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; nome: string | null; texto: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [texto, setTexto] = useState(pronta);
  const [escrito, setEscrito] = useState('');
  const [recado, setRecado] = useState<MensagemAPessoa | null>(null);
  if (recado) return <RecadoPorConta titulo="O aviso do cashback" feito="Guardado" recado={recado} aoFechar={aoFechar} />;

  const curto = texto.trim().length < 10 ? 'Escreva a mensagem.' : undefined;
  const pronto = !curto && confirmouEscrevendo('enviar', alvo.numero, escrito);
  const mandar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.cashback(alvo.id, { versao: alvo.versao, texto: texto.trim(), escrito }),
      (r) => {
        aoMudar();
        if (r.mensagem.foi !== true) return setRecado(r.mensagem);
        toast.success(`Mandado${nome ? ` a ${nome.trim().split(/\s+/)[0]}` : ''}, pelo WhatsApp da loja.`);
        aoFechar();
      },
    );
  };
  const id = 'dados-cashback-texto';
  return (
    <Quadro titulo="Avisar do cashback" botao="Mandar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={mandar}>
      <Campo id={id} rotulo="A mensagem" dica="O prazo continua contando." erro={curto}>
        <textarea id={id} className={AREA_DE_TEXTO} rows={6} maxLength={700} value={texto} onChange={(e) => setTexto(e.target.value)} {...ligado(id, { dica: true, erro: curto })} />
      </Campo>
      <EscrevaParaConfirmar id="dados-cashback" verbo="enviar" para="mandar" numero={alvo.numero} valor={escrito} aoMudar={setEscrito} aoEnviar={mandar} />
    </Quadro>
  );
}

/** Baixa a cópia já montada. A cópia segue no pedido quando o arquivo não chega aqui. */
export async function baixarACopia(id: string, numero: number): Promise<void> {
  try {
    const { blob, nome } = await apiDados.baixarCopia(id, numero);
    baixarAnexo(blob, nome);
  } catch {
    toast.error('A cópia está pronta, mas não baixou. Toque em "Baixar a cópia", no pedido.', 9000);
  }
}

export function DialogoDaCopia({ alvo, aberto, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; aberto: PedidoAberto }) {
  const p = usePin(apiDados.pin);
  const envio = useEnvio({ aoFechar, aoMudar }, p);
  const [como, setComo] = useState<'impressa' | 'link'>('impressa');
  const [escrito, setEscrito] = useState('');
  const [link, setLink] = useState<LinkDaCopia | null>(null);
  if (link) return <LinkECodigo link={link} aoFechar={aoFechar} />;

  const pronto = confirmouEscrevendo('entregar', alvo.numero, escrito) && p.completo && !p.travado;
  const entregar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.copia(alvo.id, { versao: alvo.versao, como, escrito, pin: p.pin }),
      (r) => {
        aoMudar();
        if (r.link) return setLink(r.link);
        toast.success('Guardado. Imprima e entregue na mão da pessoa.', 7000);
        void baixarACopia(alvo.id, r.numero);
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Entregar a cópia" botao="Entregar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={entregar}>
      <p>
        <b>{aberto.titulo}</b>. {aberto.oPedido[0]?.valor}.
      </p>
      <Escolhas
        legenda="Como a pessoa recebe"
        opcoes={[
          { v: 'impressa', rotulo: 'Impressa, na loja', dica: 'O arquivo baixa agora, para imprimir' },
          { v: 'link', rotulo: 'Por link, com código', dica: 'O link abre por 7 dias, e o código vai por outro caminho' },
        ]}
        valor={como}
        aoMudar={setComo}
      />
      <p className={`text-xs ${texto2}`}>A cópia nunca vai anexada em conversa nem em e-mail.</p>
      <EscrevaParaConfirmar id="dados-copia" verbo="entregar" para="entregar" numero={alvo.numero} valor={escrito} aoMudar={setEscrito} aoEnviar={entregar} />
      <BlocoDoPin p={p} id="dados-copia-pin" oQue="Entregar a cópia" aoConfirmar={entregar} />
    </Quadro>
  );
}

/** O link e o código, cada um com o seu "Copiar": quem recebe os dois pelo mesmo caminho perde a segunda trava. */
function LinkECodigo({ link, aoFechar }: { link: LinkDaCopia; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="O link e o código"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-4 text-sm">
        <Faixa tom="aviso" titulo={`O link abre até ${link.ate}`} aoVivo>
          Mande o link de um jeito e o código de outro. O código não aparece de novo.
        </Faixa>
        <div className="min-w-0 space-y-2">
          <Campo id="dados-link" rotulo="1. A mensagem com o link">
            <textarea id="dados-link" className={AREA_DE_TEXTO} rows={7} readOnly value={link.texto} />
          </Campo>
          <Button type="button" className={BOTAO_DO_PE} onClick={() => void copiar(link.texto, 'Mensagem copiada.')}>
            Copiar a mensagem
          </Button>
        </div>
        <div className="min-w-0 space-y-2">
          <Campo id="dados-link-codigo" rotulo="2. O código, por outro caminho" dica="Por telefone, ou na loja.">
            <Input id="dados-link-codigo" readOnly className="max-w-52 font-mono text-lg font-semibold tracking-widest" value={link.codigo} {...ligado('dados-link-codigo', { dica: true })} />
          </Campo>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void copiar(link.codigo, 'Código copiado.')}>
            Copiar o código
          </Button>
        </div>
      </div>
    </Dialogo>
  );
}

/** O texto da resposta, para a pessoa copiar. Nada sai daqui. */
export function DialogoDaResposta({ texto: pronta, encerrar, aoFechar }: { texto: string; encerrar: boolean; aoFechar: () => void }) {
  const [texto, setTexto] = useState(pronta);
  const id = 'dados-resposta';
  return (
    <Dialogo
      titulo="Responder à pessoa"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button
            type="button"
            className={BOTAO_DO_PE}
            disabled={!texto.trim()}
            onClick={async () => {
              if (await copiar(texto.trim(), 'Texto copiado.')) aoFechar();
            }}
          >
            Copiar
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <Campo id={id} rotulo="O texto" dica={`Copie e mande de onde a pessoa falou com você.${encerrar ? ' Depois de mandar, encerre o pedido.' : ''}`}>
          <textarea id={id} className={AREA_DE_TEXTO} rows={11} value={texto} onChange={(e) => setTexto(e.target.value)} {...ligado(id, { dica: true })} />
        </Campo>
      </div>
    </Dialogo>
  );
}

/** Encerrar sem apagar nem entregar: por que o pedido acabou. O "corrigido" tem o botão dele. */
export function DialogoEncerrar({ alvo, fechos, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; fechos: readonly { como: Fecho; nome: string }[] }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [como, setComo] = useState<Fecho | null>(null);
  const encerrar = () => {
    if (!como) return;
    void envio.mandar(
      () => apiDados.fechar(alvo.id, { versao: alvo.versao, como }),
      () => {
        toast.success('Pedido encerrado.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Encerrar o pedido" botao="Encerrar" pronto={!!como} envio={envio} aoFechar={aoFechar} aoEnviar={encerrar}>
      <Escolhas legenda="O que houve" opcoes={fechos.map((f) => ({ v: f.como, rotulo: f.nome }))} valor={como} aoMudar={setComo} />
      <p className={`text-xs ${texto2}`}>O pedido encerrado não abre de novo. Se a pessoa voltar, anote outro.</p>
    </Quadro>
  );
}

export function DialogoCorrigi({ alvo, aberto, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; aberto: PedidoAberto }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [nome, setNome] = useState('');
  const curto = nome.trim().length === 1 ? 'Escreva o nome.' : undefined;
  const guardar = () => {
    if (curto) return;
    void envio.mandar(
      () => apiDados.fechar(alvo.id, { versao: alvo.versao, como: 'corrigido', ...(nome.trim() ? { nome: nome.trim() } : {}) }),
      () => {
        toast.success(nome.trim() ? 'Guardado, com o nome certo no cadastro.' : 'Guardado. O pedido está feito.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'dados-corrigi-nome';
  return (
    <Quadro titulo="Já corrigi" botao="Guardar" pronto={!curto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>Corrija antes nos lugares da lista, e depois guarde aqui.</p>
      {aberto.quem !== 'equipe' && (
        <Campo id={id} rotulo="O nome certo, se era ele que estava errado" dica="O Regem troca o nome no cadastro." erro={curto}>
          <Input
            id={id}
            value={nome}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setNome(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') guardar();
            }}
            {...ligado(id, { dica: true, erro: curto })}
          />
        </Campo>
      )}
    </Quadro>
  );
}

/** O limite do servidor para a foto do pedido assinado. */
const LIMITE_DO_PAPEL = 5 * 1024 * 1024;
/** A foto vira um JPG menor; o PDF vai como está. */
async function oPapel(arquivo: File): Promise<File> {
  if (ehPdf(arquivo)) {
    if (arquivo.size > LIMITE_DO_PAPEL) throw new Error('O PDF passa de 5 MB. Mande uma foto do papel.');
    return arquivo;
  }
  if (!pareceFoto(arquivo)) throw new Error('Mande uma foto ou um PDF.');
  const foto = await novaFoto(arquivo).catch(() => {
    throw new Error(FOTO_NAO_ABRIU);
  });
  URL.revokeObjectURL(foto.url);
  if (foto.arquivo.size > LIMITE_DO_PAPEL) throw new Error('A foto ficou grande demais. Tire outra mais de perto.');
  return foto.arquivo;
}

export function DialogoEntregarGravacao({ alvo, trecho, de, hoje, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; trecho: string; de: string; hoje: string }) {
  const p = usePin(apiDados.pin);
  const envio = useEnvio({ aoFechar, aoMudar }, p);
  const [a, setA] = useState<'policia' | 'justica' | null>(null);
  const [papel, setPapel] = useState('');
  const [recebeu, setRecebeu] = useState('');
  const [dia, setDia] = useState(hoje);
  const [foto, setFoto] = useState<File | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erroDaFoto, setErroDaFoto] = useState('');
  const pronto = !!a && papel.trim().length >= 2 && recebeu.trim().length >= 2 && diaCabe(dia, de, hoje) && !lendo && !erroDaFoto && p.completo && !p.travado;
  const escolher = async (arquivo: File | null) => {
    setFoto(null);
    setErroDaFoto('');
    if (!arquivo) return;
    setLendo(true);
    try {
      setFoto(await oPapel(arquivo));
    } catch (e) {
      setErroDaFoto(e instanceof Error ? e.message : FOTO_NAO_ABRIU);
    } finally {
      setLendo(false);
    }
  };
  const guardar = () => {
    if (!pronto || !a) return;
    void envio.mandar(
      () => apiDados.entregarGravacao(alvo.id, { versao: alvo.versao, a, papel: papel.trim(), recebeu: recebeu.trim(), dia, pin: p.pin }, foto),
      () => {
        toast.success('Guardado, com quem recebeu e quando.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'dados-entregar';
  const dicaDaFoto = lendo ? 'Um instante, estou abrindo o arquivo.' : 'Foto ou PDF, se tiver. Até 5 MB.';
  return (
    <Quadro titulo="Entregar a gravação" botao="Guardar" pronto={pronto} envio={envio} p={p} aoFechar={aoFechar} aoEnviar={guardar}>
      {trecho && <p>{trecho}</p>}
      <Escolhas legenda="Quem pediu" opcoes={[{ v: 'policia', rotulo: 'A polícia' }, { v: 'justica', rotulo: 'A Justiça' }]} valor={a} aoMudar={setA} />
      <Campo id={`${id}-papel`} rotulo="Número do papel" dica="O do boletim, do ofício ou do processo.">
        <Input id={`${id}-papel`} value={papel} maxLength={60} autoComplete="off" onChange={(e) => setPapel(e.target.value)} {...ligado(`${id}-papel`, { dica: true })} />
      </Campo>
      <Campo id={`${id}-recebeu`} rotulo="Quem recebeu">
        <Input id={`${id}-recebeu`} value={recebeu} maxLength={80} autoComplete="off" onChange={(e) => setRecebeu(e.target.value)} />
      </Campo>
      <CampoDoDia id={`${id}-dia`} rotulo="Entregue em" valor={dia} aoMudar={setDia} de={de} ate={hoje} erro={dia && !diaCabe(dia, de, hoje) ? 'Do dia da gravação até hoje.' : undefined} />
      <Campo id={`${id}-foto`} rotulo="Foto do pedido assinado" dica={dicaDaFoto} erro={erroDaFoto || undefined}>
        <Input
          id={`${id}-foto`}
          type="file"
          accept={`${ACEITA_DA_FOTO},application/pdf,.pdf`}
          onChange={(e) => void escolher(e.target.files?.[0] ?? null)}
          {...ligado(`${id}-foto`, { dica: true, erro: erroDaFoto || undefined })}
        />
      </Campo>
      <p className={`text-xs ${texto2}`}>A gravação é entregue por você, em mãos. O Regem não recebe o vídeo.</p>
      <BlocoDoPin p={p} id={`${id}-pin`} oQue="Entregar a gravação" aoConfirmar={guardar} />
    </Quadro>
  );
}
