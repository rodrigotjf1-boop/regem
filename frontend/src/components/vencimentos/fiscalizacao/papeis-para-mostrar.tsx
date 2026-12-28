'use client';

import { apiCozinha } from '@/lib/api-cozinha';
import { TOM } from '@/lib/dados-da-loja';
import { cn } from '@/lib/utils';
import type { MostrarNaTela, PapelParaMostrar, Porta } from '@/lib/visita-do-fiscal';
import { Button, buttonVariants } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Linhas } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Carregando, NaoAbriu, type Lista } from '../governo/leitura';
import { abrirArquivo, abrirEmOutraAba } from '../pecas';

// OS PAPÉIS PARA MOSTRAR (protótipo `mockups/regem-quando-o-fiscal-chega.html`, "O fiscal está aqui"): o que este fiscal costuma pedir, como cada papel está nesta loja agora e
// onde ele abre. O servidor diz tudo: o que está vencido ou incompleto aparece assim. Cada um abre em outra aba, para a visita continuar onde estava.

export function PapeisParaMostrar({ l, tentar }: { l: Lista<MostrarNaTela, object>; tentar: () => void }) {
  if (l.tipo === 'lendo') return <Carregando oQue="Vendo os papéis desta loja…" />;
  if (l.tipo === 'erro') return <NaoAbriu tentar={tentar}>Não consegui ver agora como estão os papéis. Mostre os que estão na loja.</NaoAbriu>;
  const d = l.v;
  return (
    <div className="space-y-3 text-sm">
      <p>{d.costuma}</p>
      <Linhas
        rotulo="Papéis para mostrar"
        itens={d.papeis.map((p) => ({
          chave: p.id,
          titulo: p.nome,
          texto: p.sub,
          lado: (
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <Selo tom={TOM[p.tom]} quebrar>
                {p.rotulo}
              </Selo>
              {p.portas.map((porta) => (
                <BotaoDaPorta key={`${porta.tipo}-${porta.nome}`} papel={p} porta={porta} />
              ))}
            </span>
          ),
        }))}
      />
      <p className={`text-xs ${texto2}`}>{d.nota}</p>
    </div>
  );
}

function BotaoDaPorta({ papel, porta }: { papel: PapelParaMostrar; porta: Porta }) {
  // Com mais de um arquivo (dois meses da planilha, dois comprovantes), o botão diz qual é.
  const varios = papel.portas.length > 1;
  const nome = varios ? `Mostrar: ${papel.nome}, ${porta.nome}` : `Mostrar: ${papel.nome}`;
  const texto = varios ? porta.nome : 'Mostrar';
  if (porta.tipo === 'tela')
    return (
      <a href={porta.caminho} target="_blank" rel="noopener" aria-label={nome} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), BOTAO_DO_PE)}>
        {texto}
      </a>
    );
  const abrir = () =>
    porta.tipo === 'papel'
      ? abrirArquivo(porta.id, porta.nome)
      : abrirEmOutraAba(async () => (await apiCozinha.planilhaEmPdf({ lojaId: porta.lojaId, mes: porta.mes })).blob, `${papel.nome}, ${porta.nome}`);
  return (
    <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={nome} onClick={() => void abrir()}>
      {texto}
    </Button>
  );
}
