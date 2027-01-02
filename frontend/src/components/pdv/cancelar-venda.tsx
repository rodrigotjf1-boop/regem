'use client';

import { useEffect, useId, useState } from 'react';
import { api, getCategoria, getColaboradorDaSessao } from '@/lib/api';
import { toast } from '@/lib/toast';
import { avisarEstornoGogem } from '@/lib/estorno-gogem';
import { avisarComprovante } from '@/lib/comprovante';
import { avisarQueMudou, cancelaSozinho, nomeDaVenda, recusaPedido } from '@/lib/pedidos-de-cancelamento';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { AvisoDoPix, useAvisoDoPix, type AvisoDoPix as DadosDoPix } from '@/components/delivery/aviso-do-pix';
import type { MarcaDaPerda } from '@/components/delivery/itens-da-perda';
import { DestinoDosInsumos } from './destino-dos-insumos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO DE UMA VENDA FECHADA, o mesmo em Cupons, no "Buscar / cancelar cupom" do Balcão e em Delivery › Cupons (pedido do dono, 26/12/2026: quem é
// da Execução precisa "pedir um cancelamento para alguém depois autorizar"):
//  · quem cancela sozinho (presidente, gerente, ou o caixa com o cancelamento liberado): cancela, e responde ao pedido em aberto;
//  · quem não cancela: PEDE, com o motivo — a venda continua valendo até alguém autorizar —, ou cancela na hora com a senha de quem
//    libera, se essa pessoa está ao lado.
// O servidor confere tudo de novo; a tela só mostra o caminho de cada um.

const quando = (d?: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const mensagem = (e: unknown, padrao: string) => (e instanceof Error ? e.message : padrao);

export function CancelarVenda({
  venda,
  aoCancelar,
  aoMudar,
}: {
  /** A venda como `GET /vendas/cupons/:id` a devolve. */
  venda: any;
  /** Cancelada: fechar o detalhe e reler a lista. */
  aoCancelar: () => void;
  /** O pedido entrou ou saiu: reler esta venda. */
  aoMudar: () => void;
}) {
  const id = useId();
  const [categoria, setCategoria] = useState<string | null>(null);
  const [livre, setLivre] = useState<boolean | null>(null);
  const [motivo, setMotivo] = useState('');
  const [reaproveitado, setReaproveitado] = useState(true);
  const [perda, setPerda] = useState<MarcaDaPerda[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [comSenha, setComSenha] = useState(false);
  const [erro, setErro] = useState('');
  // Paga no Pix online (a retirada e a entrega do cardápio): cancelar devolve o valor ao cliente, e a tela pergunta antes.
  const pix = useAvisoDoPix({ valor: venda.voltaNoPix ?? null });

  useEffect(() => {
    const c = getCategoria();
    setCategoria(c);
    if (cancelaSozinho(c)) return setLivre(true);
    // Sem a resposta, vale o caminho de quem não cancela sozinho: pedir funciona sempre.
    let vivo = true;
    api
      .vendasConfig()
      .then((r: any) => vivo && setLivre(!!r?.cancelamentoLivre))
      .catch(() => vivo && setLivre(false));
    return () => {
      vivo = false;
    };
  }, []);

  const emAberto = !!venda.cancelamentoPedidoEm;
  const meu = emAberto && venda.cancelamentoPedidoPorId === getColaboradorDaSessao();

  async function cancelar(senhaAutorizacao?: string) {
    if (!senhaAutorizacao && !confirm(`Cancelar a venda ${nomeDaVenda(venda)}? O caixa é estornado.`)) return;
    setOcupado(true);
    setErro('');
    try {
      const r: any = await api.cancelarVenda(venda.id, {
        motivo: motivo.trim() || undefined,
        reaproveitado,
        ...(!reaproveitado && perda ? { perdaItens: perda } : {}),
        ...(senhaAutorizacao ? { senhaAutorizacao } : {}),
      });
      toast.success(`Venda cancelada. ${r?.estoqueAviso ?? 'Caixa estornado.'}`);
      avisarEstornoGogem(r);
      avisarComprovante(r);
      avisarQueMudou();
      setComSenha(false);
      aoCancelar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível cancelar.'));
    } finally {
      setOcupado(false);
    }
  }

  async function pedir() {
    if (motivo.trim().length < 3) return setErro('Escreva o motivo: quem autoriza precisa dele.');
    setOcupado(true);
    setErro('');
    try {
      const r: any = await api.pedirCancelamentoDaVenda(venda.id, motivo.trim());
      toast.success(r?.jaPedido ? 'O cancelamento desta venda já estava pedido.' : 'Pedido enviado. A venda continua valendo até alguém autorizar.');
      setMotivo('');
      avisarQueMudou();
      aoMudar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível pedir o cancelamento.'));
      aoMudar(); // a venda pode ter mudado por outra tela: mostra como ela está agora
    } finally {
      setOcupado(false);
    }
  }

  async function tirarPedido() {
    if (!confirm(meu ? 'Desistir do pedido? A venda continua valendo.' : 'Recusar o cancelamento? A venda continua valendo.')) return;
    setOcupado(true);
    setErro('');
    try {
      await api.tirarPedidoDeCancelamento(venda.id);
      toast.success(meu ? 'Pedido retirado. A venda continua valendo.' : 'Cancelamento recusado. A venda continua valendo.');
      avisarQueMudou();
      aoMudar();
    } catch (e) {
      setErro(mensagem(e, 'Não foi possível tirar o pedido.'));
      avisarQueMudou();
      aoMudar();
    } finally {
      setOcupado(false);
    }
  }

  if (livre === null) return <p className="text-sm text-muted-foreground">Carregando…</p>;

  const pedidoEmAberto = emAberto && (
    <div className="rounded-lg border border-warn/50 bg-warn/10 p-3 text-sm" role="status">
      <p className="font-semibold">
        {meu ? 'Você pediu' : `${venda.cancelamentoPedidoPorNome ?? 'Alguém da equipe'} pediu`} o cancelamento desta venda
      </p>
      <p className="break-words">Motivo: {venda.cancelamentoPedidoMotivo ?? '—'}</p>
      <p className="text-xs text-secondary-foreground">
        {quando(venda.cancelamentoPedidoEm)} · {livre ? 'esperando a sua resposta' : 'esperando autorização; a venda continua valendo'}
      </p>
    </div>
  );
  const destino = (
    <DestinoDosInsumos
      key={venda.id}
      comandaId={venda.id}
      itens={venda.itens ?? []}
      reaproveitado={reaproveitado}
      onReaproveitado={setReaproveitado}
      onPerda={setPerda}
    />
  );
  const campoDoMotivo = (rotulo: string, exemplo: string) => (
    <div className="space-y-1">
      <Label htmlFor={`${id}-motivo`} className="text-xs">{rotulo}</Label>
      <Input id={`${id}-motivo`} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} placeholder={exemplo} />
    </div>
  );
  const recusar = emAberto && (meu || recusaPedido(categoria)) && (
    <Button type="button" variant="outline" className="w-full" disabled={ocupado} onClick={tirarPedido}>
      {meu ? 'Desistir do pedido' : 'Recusar o pedido'}
    </Button>
  );
  const oErro = erro && !comSenha && <p className="text-sm text-destructive" role="alert">{erro}</p>;
  const noApp = venda.pagoNoApp && (
    <p className="rounded-lg border border-warn/50 bg-warn/10 p-3 text-sm" role="note">
      O pedido {venda.pagoNoApp} foi pago no aplicativo. Cancelar aqui tira a venda da loja, mas <b>não devolve o dinheiro ao cliente</b>: quem
      devolve é o aplicativo.
    </p>
  );

  if (livre)
    return (
      <div className="space-y-2">
        {pedidoEmAberto}
        {campoDoMotivo('Motivo do cancelamento (opcional)', emAberto ? 'Em branco: o motivo de quem pediu' : 'Ex.: pedido errado')}
        {destino}
        {noApp}
        <AvisoDoPix id={`${id}-pix`} m={pix} />
        {oErro}
        <Button type="button" variant="destructive" className="w-full" disabled={ocupado || !pix.liberado} onClick={() => cancelar()}>
          {ocupado ? 'Aguarde…' : emAberto ? 'Autorizar e cancelar a venda' : 'Cancelar venda (estornar)'}
        </Button>
        {recusar}
      </div>
    );

  return (
    <div className="space-y-2">
      {pedidoEmAberto || (
        <>
          <p className="text-sm">Quem cancela é o gerente ou o presidente. Peça aqui: ele vê o pedido e autoriza depois.</p>
          {campoDoMotivo('Motivo do cancelamento', 'Ex.: o cliente desistiu')}
        </>
      )}
      {oErro}
      {!emAberto && (
        <Button type="button" className="w-full" disabled={ocupado} onClick={pedir}>
          {ocupado ? 'Aguarde…' : 'Pedir o cancelamento'}
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-10 w-full whitespace-normal"
        disabled={ocupado}
        onClick={() => {
          setErro('');
          setComSenha(true);
        }}
      >
        Cancelar agora com a senha de quem libera
      </Button>
      {recusar}
      {comSenha && (
        <CancelarComSenha ocupado={ocupado} erro={erro} venda={venda} pix={pix} destino={<>{destino}{noApp}</>} aoFechar={() => setComSenha(false)} aoCancelar={cancelar} />
      )}
    </div>
  );
}

function CancelarComSenha({
  venda,
  pix,
  destino,
  ocupado,
  erro,
  aoFechar,
  aoCancelar,
}: {
  venda: any;
  pix: DadosDoPix;
  destino: React.ReactNode;
  ocupado: boolean;
  erro: string;
  aoFechar: () => void;
  aoCancelar: (senha: string) => void;
}) {
  const id = useId();
  const [senha, setSenha] = useState('');
  const campoSenha = useSenhaSemSalvar(); // o navegador não oferece guardar a senha do gestor (V54)
  return (
    <Dialogo
      titulo="Cancelar a venda agora"
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>Voltar</Button>
          <Button type="button" variant="destructive" disabled={ocupado || !senha.trim() || !pix.liberado} onClick={() => aoCancelar(senha)}>
            {ocupado ? 'Cancelando…' : 'Cancelar a venda'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>{nomeDaVenda(venda)}: a venda é cancelada e o caixa é estornado.</p>
        {destino}
        <AvisoDoPix id={`${id}-pix`} m={pix} />
        <div className="space-y-1">
          <Label htmlFor={`${id}-senha`}>Senha de quem libera (presidente, gerente ou supervisão)</Label>
          <Input id={`${id}-senha`} {...campoSenha} value={senha} onChange={(e) => setSenha(e.target.value)} />
        </div>
        {erro && <p className="text-destructive" role="alert">{erro}</p>}
      </div>
    </Dialogo>
  );
}
