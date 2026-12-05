'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';
import { MOTIVO_DA_PREVIA, RECUSAS_QUE_RELEEM, enviarCorrecao, usePreviaDaCorrecao } from '@/lib/correcao-do-estoque';
import { comSinal, diaBR, especieDaLinha, numero, reais, tituloDaLinha, type LinhaParaCorrigir, type ResultadoDaCorrecao } from '@/lib/movimentacoes';
import { CampoMotivo, MOTIVO_VAZIO, motivoDe } from './campo-motivo';
import { CampoSenhaGestor } from './campo-senha-gestor';
import { PreviaDaCorrecao } from './previa-da-correcao';
import type { ProdutoDaGaveta } from './dialogo-corrigir-movimento';

const SENHA = new Set(['SENHA_ERRADA', 'SENHA_TRAVADA', 'SENHA_OBRIGATORIA']);

/**
 * DESFAZER um lançamento inteiro (MV-2): o estorno tira a linha do saldo, do custo médio e do lote; a linha continua na lista
 * marcada "Desfeita", com quem liberou e o motivo. A conta a pagar não muda (MV-8): o aviso da prévia aponta onde acertar.
 */
export function DialogoDesfazerMovimento({
  produto,
  linha,
  verValores,
  aoFechar,
  aoFeito,
}: {
  produto: ProdutoDaGaveta;
  linha: LinhaParaCorrigir;
  verValores: boolean;
  aoFechar: (reler: boolean) => void;
  aoFeito: (r: ResultadoDaCorrecao) => void;
}) {
  const especie = especieDaLinha(linha);
  const eContagem = especie === 'contagem' || especie === 'contado';
  const eEntrada = linha.tipo === 'entrada';
  const [motivo, setMotivo] = useState(MOTIVO_VAZIO);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [erroSenha, setErroSenha] = useState<string | null>(null);
  const [reler, setReler] = useState(false);
  const [enviando, setEnviando] = useState(false);

  const motivoEscrito = motivoDe(motivo);
  const url = `/estoque/movimentos/${linha.id}/desfazer`;
  // A prévia sai na hora (não depende de nada que a pessoa digita); o motivo só vai junto quando escolhido.
  const previa = usePreviaDaCorrecao(url, { motivo: MOTIVO_DA_PREVIA, linhaVista: linha.linhaViva });
  const pode = motivoEscrito.length >= 3 && senha.length > 0 && !enviando && !!previa.resultado;

  const titulo = eContagem ? 'Desfazer o ajuste da contagem' : eEntrada ? 'Desfazer a entrada' : 'Desfazer o lançamento';
  const opcoes = eContagem
    ? ['Produto contado no lugar errado', 'Contagem feita pela metade']
    : eEntrada
      ? ['Entrada lançada em dobro', 'Mercadoria devolvida ao fornecedor', 'Lançada no produto errado']
      : ['Lançado em dobro', 'Lançado no produto errado'];

  async function desfazer(e: React.FormEvent) {
    e.preventDefault();
    if (!pode) return;
    setErro(null);
    setErroSenha(null);
    setEnviando(true);
    try {
      const r = await enviarCorrecao(url, `desfazer-movimento:${linha.id}`, { motivo: motivoEscrito, linhaVista: linha.linhaViva }, senha);
      toast.success(r.repetido ? 'Já estava desfeito por este pedido.' : eContagem ? 'Ajuste desfeito.' : 'Lançamento desfeito.');
      aoFeito(r);
    } catch (err) {
      const codigo = String((err as { code?: unknown } | null)?.code ?? '');
      const msg = err instanceof Error ? err.message : 'Não consegui desfazer.';
      if (SENHA.has(codigo)) setErroSenha(msg);
      else setErro(msg);
      if (RECUSAS_QUE_RELEEM.has(codigo)) setReler(true);
    } finally {
      setEnviando(false);
    }
  }

  const id = `desfazer-${linha.id}`;
  return (
    <Dialogo
      titulo={`${titulo} · ${produto.nome}`}
      aoFechar={() => aoFechar(reler)}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={() => aoFechar(reler)}>
            Cancelar
          </Button>
          <Button type="submit" form={id} variant="destructive" disabled={!pode}>
            {enviando ? 'Desfazendo…' : titulo}
          </Button>
        </>
      }
    >
      <form id={id} onSubmit={desfazer} className="space-y-4">
        <div className="rounded-md border border-border px-3 py-2 text-sm">
          <b className="block font-display">{eContagem ? 'O ajuste' : 'Como está'}</b>
          <span className="block">
            {tituloDaLinha(linha)} · {diaBR(linha.data)}
            {linha.documento ? ` · ${linha.documento}` : ''}
          </span>
          <span className="block font-mono">
            {eContagem ? (
              <>
                contaram {numero(linha.contado)} {produto.unidade} · ajuste {comSinal(linha.quantidade)} {produto.unidade}
              </>
            ) : (
              <>
                {numero(linha.quantidade)} {produto.unidade}
                {verValores && linha.custoUnitario != null ? ` × ${reais(linha.custoUnitario)}` : ''}
              </>
            )}
          </span>
        </div>
        <p className="rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2 text-sm">
          {eContagem
            ? 'Desfazer tira o ajuste inteiro. Para trocar o número contado, use "Corrigir o contado".'
            : 'Desfazer tira o lançamento inteiro do estoque. Para mudar só a quantidade ou o custo, use "Corrigir".'}
        </p>
        <PreviaDaCorrecao estado={previa} unidade={produto.unidade} rotuloDaLinha={eContagem ? 'Ajuste' : 'Este lançamento'} verValores={verValores} desfazer porContado={eContagem} vazio="Calculando o que muda…" />
        {eContagem && <p className="text-sm text-secondary-foreground">O número contado continua no histórico da contagem.</p>}
        <CampoMotivo id={id} opcoes={opcoes} valor={motivo} aoMudar={setMotivo} />
        <CampoSenhaGestor id={`${id}-senha`} valor={senha} aoMudar={setSenha} erro={erroSenha} />
        {erro && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
            {erro}
          </p>
        )}
      </form>
    </Dialogo>
  );
}
