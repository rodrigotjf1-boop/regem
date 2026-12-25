'use client';

import { useEffect, useState } from 'react';
import { AvisoDeAtualizacao, ErroDeLeitura } from '@/components/relatorios/pecas';
import { useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import type { ChaveDaAcao, ContadorDaEmpresa, ProdutoAberto } from '@/lib/conferencia-fiscal';
import { CodigosDoProduto } from './codigos-do-produto';
import { DePara } from './de-para';
import { DialogoCorrigir } from './dialogo-corrigir';
import { DialogoDeixar, DialogoVoltar } from './dialogo-deixar';
import { DialogoMandar } from './dialogo-mandar';
import { DialogoPedir } from './dialogo-pedir';
import { DialogoResposta } from './dialogo-resposta';
import { Faixa, type TomDaFaixa } from './faixa';
import { Fontes } from './fontes';

const TOM_DO_TOPO: Record<ProdutoAberto['situacao'], TomDaFaixa> = {
  trava: 'critico', combina: 'aviso', confirmou: 'marca', contador: 'info', naplica: 'info', corrigido: 'ok', certo: 'ok',
};
const TOPO = 'conferencia-produto-topo';

/**
 * A gaveta de um produto: hoje × proposto, por quê (com a norma e o dia em que foi lida), o que muda, o que aconteceu e as ações que o
 * servidor oferece a quem está olhando. Depois de uma ação ela lê tudo de novo, com o que já estava na tela à vista.
 */
export function GavetaDoProduto({ id, nome, contador, recarga, aoFechar, aoMudar }: {
  id: string;
  /** O nome que a lista já mostrava: o título enquanto o produto não chega. */
  nome: string | null;
  contador: ContadorDaEmpresa | null;
  /** Muda a cada ação feita na tela. */
  recarga: number;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const leitura = useLeitura(() => apiConferenciaFiscal.produto(id), id, true, recarga);
  const p = leitura.dados;
  // O diálogo fica com o produto do clique: a gaveta relê por baixo dele, e o que a pessoa conferiu não muda na frente dela (V141).
  const [dialogo, setDialogo] = useState<{ acao: ChaveDaAcao; p: ProdutoAberto } | null>(null);
  // O botão que abriu o diálogo pode sumir na releitura (corrigiu, saiu da lista): o foco não se perde, vai para a faixa do topo.
  useEffect(() => {
    if (p && document.activeElement === document.body) document.getElementById(TOPO)?.focus();
  }, [p]);

  return (
    <>
      <Gaveta
        titulo={p?.nome ?? nome ?? 'Produto'}
        aoFechar={aoFechar}
        voltarPara="conferencia-titulo"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {p?.acoes.map((a) => (
              <Button
                key={a.chave}
                type="button"
                variant={a.chave === 'corrigir' || a.chave === 'pedir' ? 'default' : 'outline'}
                className="h-auto min-h-11 whitespace-normal"
                onClick={() => setDialogo({ acao: a.chave, p })}
              >
                {a.rotulo}
              </Button>
            ))}
          </>
        }
      >
        <div className="space-y-5 text-sm">
          {leitura.erro ? (
            <ErroDeLeitura oQue="este produto" motivo={leitura.erro} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
          ) : leitura.semAcesso ? (
            <p role="alert">O seu perfil não abre a conferência fiscal.</p>
          ) : !p ? (
            <SkeletonList rows={4} />
          ) : (
            <>
              {leitura.falhaAoAtualizar && (
                <AvisoDeAtualizacao oQue="este produto" motivo={leitura.falhaAoAtualizar} aoTentar={leitura.recarregar} ocupado={leitura.carregando} />
              )}
              <Corpo p={p} />
            </>
          )}
        </div>
      </Gaveta>
      {dialogo && <DialogoDaAcao {...dialogo} contador={contador} aoFechar={() => setDialogo(null)} aoMudar={aoMudar} voltarPara={TOPO} />}
    </>
  );
}

function DialogoDaAcao({ acao, p, contador, ...comum }: {
  acao: ChaveDaAcao;
  p: ProdutoAberto;
  contador: ContadorDaEmpresa | null;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const visto = { id: p.id, versao: p.versao };
  const explicacao = p.acoes.find((a) => a.chave === acao)?.dica ?? null;
  switch (acao) {
    case 'corrigir':
      return <DialogoCorrigir produto={p} {...comum} />;
    case 'mandar':
      return p.mandar ? <DialogoMandar itens={[visto]} mensagem={p.mandar.mensagem} contador={contador} {...comum} /> : null;
    case 'responder':
      return <DialogoResposta perguntados={[{ ...visto, nome: p.nome, trava: p.trava, proposta: p.proposta }]} contador={contador} {...comum} />;
    case 'nao_se_aplica':
      return <DialogoDeixar produto={p} explicacao={explicacao} {...comum} />;
    case 'voltar':
      return <DialogoVoltar produto={p} explicacao={explicacao} {...comum} />;
    case 'pedir':
      return <DialogoPedir produto={p} {...comum} />;
  }
}

function Corpo({ p }: { p: ProdutoAberto }) {
  const apoio = [p.categoria, p.codigo && `código ${p.codigo}`, p.venda?.frase].filter(Boolean).join(' · ');
  const conferir = p.situacao !== 'certo' && p.situacao !== 'corrigido';
  return (
    <>
      {apoio && <p className={`break-words ${texto2}`}>{apoio}</p>}
      <Faixa id={TOPO} tom={TOM_DO_TOPO[p.situacao]} titulo={p.topo.titulo} texto={p.topo.texto} />
      {!p.aVenda && <p>Este produto não está à venda agora. Ele fica fora da lista até voltar.</p>}
      {conferir && !p.acoes.some((a) => a.chave !== 'pedir') && <p>Quem corrige é o presidente.</p>}

      <CodigosDoProduto codigos={p.codigos} cabecalhos={p.cabecalhos} />

      {p.porque.length > 0 && (
        <Assunto titulo="Por quê">
          <ul className="space-y-3">
            {p.porque.map((r) => (
              <li key={`${r.regra}-${r.campo}`} className="break-words">
                <b className="block">{r.titulo}</b>
                <span className="block">{r.texto}</span>
                <span className={`block ${texto2}`}>
                  Regra: {r.norma}
                  {r.estados.length > 0 && ` (${r.estados.join(', ')})`}
                </span>
                <Fontes fontes={r.fontes} />
              </li>
            ))}
          </ul>
          <p className={texto2}>{p.normasLidasTexto}</p>
        </Assunto>
      )}

      {(p.oQueMuda.length > 0 || p.valePara) && (
        <Assunto titulo="O que muda">
          {p.oQueMuda.map((t) => (
            <p key={t}>{t}</p>
          ))}
          {p.valePara && <p>{p.valePara}</p>}
        </Assunto>
      )}

      {p.aconteceu.length > 0 && (
        <Assunto titulo="O que aconteceu">
          <ol className="space-y-3">
            {p.aconteceu.map((a, i) => (
              <li key={`${a.em}-${i}`} className="break-words border-l-2 border-border pl-3">
                <b className="block">{a.titulo}</b>
                {a.texto && <span className="block">{a.texto}</span>}
                {a.mudancas.length > 0 && <DePara mudancas={a.mudancas} />}
              </li>
            ))}
          </ol>
        </Assunto>
      )}
    </>
  );
}

function Assunto({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-display text-base font-semibold">{titulo}</h3>
      {children}
    </section>
  );
}
