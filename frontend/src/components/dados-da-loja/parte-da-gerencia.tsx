'use client';

import { useState } from 'react';
import type { Acerto } from '@/lib/cameras-da-loja';
import type { ListaDaGerencia, ParteDaGerencia as Parte } from '@/lib/dados-da-loja';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { DialogoDoCodigo, DialogoDoDocumento, DialogoSeparei } from './dialogos-da-loja';
import { DialogoDoAcerto } from './dialogos-das-cameras';
import { Linhas, NinguemPediu, Quadrinho } from './pecas';

// A PARTE DA GERÊNCIA (CD-13): fazer os passos do que sumiu ou vazou, ver o documento de quem está na loja, separar o trecho da gravação, acertar as
// câmeras da loja dela, e saber que existe um pedido. O servidor não manda a ela o que a loja tem da pessoa, nem o telefone, nem o nome de quem já não
// depende dela.

const COM = { voce: { tom: 'aviso', rotulo: 'Falta a sua parte' }, presidente: { tom: 'info', rotulo: 'Com o presidente' }, feito: { tom: 'ok', rotulo: 'Feito' } } as const;
type Qual = 'documento' | 'codigo' | 'separei';

export function ParteDaGerencia({
  dados,
  botoes,
  aoMudar,
  aoIrParaCameras,
  aoIrParaVazou,
}: {
  dados: ListaDaGerencia;
  botoes: React.ReactNode;
  aoMudar: () => void;
  aoIrParaCameras: () => void;
  aoIrParaVazou: (caso: string) => void;
}) {
  const [aberto, setAberto] = useState<{ qual: Qual; parte: Parte } | null>(null);
  const [acerto, setAcerto] = useState<Acerto | null>(null);
  if (!dados.loja) return <Faixa tom="info">Escolha a sua loja no alto da tela para ver a parte dela.</Faixa>;
  const n = dados.casos.length + dados.partes.length + dados.cameras.length;
  if (!dados.pedidos.length && !n) return <NinguemPediu botao={botoes} />;

  // A lista pode ter sido lida de novo com o diálogo aberto: vale a versão de agora.
  const parte = aberto && (dados.partes.find((p) => p.id === aberto.parte.id) ?? aberto.parte);
  const doDialogo = { aoFechar: () => setAberto(null), aoMudar };
  return (
    <div className="space-y-5">
      <Faixa tom="info" titulo="Os dados das pessoas ficam com o presidente">
        {n ? `Aqui está a sua parte: ${n === 1 ? '1 coisa para fazer' : `${n} coisas para fazer`}.` : 'Nada espera você agora.'}
      </Faixa>
      {n > 0 && (
        <Quadrinho id="dados-sua-parte" titulo="A sua parte" vazio={null}>
          <Linhas
            itens={[
              // O que sumiu vem na frente: enquanto o Regem está aberto no aparelho, cada minuto conta.
              ...dados.casos.map((c) => ({
                chave: c.id,
                titulo: c.nome,
                texto: c.texto,
                lado: (
                  <Button type="button" size="sm" className={BOTAO_DO_PE} aria-label={`Ver os passos: ${c.nome}`} onClick={() => aoIrParaVazou(c.id)}>
                    Ver os passos
                  </Button>
                ),
              })),
              ...dados.partes.map((p) => ({
                chave: p.id,
                titulo: p.titulo,
                texto: p.texto,
                lado: (
                  <span className="flex flex-wrap gap-2">
                    {p.tipo === 'gravacao' ? (
                      <Button type="button" size="sm" className={BOTAO_DO_PE} onClick={() => setAberto({ qual: 'separei', parte: p })}>
                        Já separei
                      </Button>
                    ) : (
                      <>
                        {p.temCodigo && (
                          <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto({ qual: 'codigo', parte: p })}>
                            {p.codigo ? 'Digitar o código' : 'Mandar o código'}
                          </Button>
                        )}
                        <Button type="button" size="sm" className={BOTAO_DO_PE} onClick={() => setAberto({ qual: 'documento', parte: p })}>
                          Já vi
                        </Button>
                      </>
                    )}
                  </span>
                ),
              })),
              // O que as câmeras da loja pedem. Sem o acerto pronto, a resposta é na parte Câmeras.
              ...dados.cameras.map((c) => ({
                chave: `camera-${c.titulo}`,
                titulo: c.titulo,
                texto: c.texto,
                lado: (
                  <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`${c.botao}: ${c.titulo}`} onClick={() => (c.acerto ? setAcerto(c.acerto) : aoIrParaCameras())}>
                    {c.botao}
                  </Button>
                ),
              })),
            ]}
          />
        </Quadrinho>
      )}
      <section className="space-y-2" aria-labelledby="dados-na-loja">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="dados-na-loja" className="font-display text-base font-bold">
            Pedidos na sua loja
          </h2>
          {botoes}
        </div>
        {dados.pedidos.length ? (
          <Linhas itens={dados.pedidos.map((p) => ({ chave: p.id, titulo: p.titulo, texto: p.texto, lado: <Selo tom={COM[p.com].tom}>{COM[p.com].rotulo}</Selo> }))} />
        ) : (
          <p className={`rounded-lg border border-border bg-card p-3 text-sm ${texto2}`}>Ninguém pediu nada nesta loja até agora.</p>
        )}
      </section>

      {aberto && parte && aberto.qual === 'documento' && <DialogoDoDocumento alvo={parte} nome={parte.nome} de={parte.desde} hoje={parte.ate} {...doDialogo} />}
      {aberto && parte && aberto.qual === 'codigo' && <DialogoDoCodigo alvo={parte} telefone={null} valendo={parte.codigo} {...doDialogo} />}
      {aberto && parte && aberto.qual === 'separei' && <DialogoSeparei alvo={parte} trecho={parte.trecho} de={parte.desde} hoje={parte.ate} {...doDialogo} />}
      {acerto && <DialogoDoAcerto lojaId={dados.loja.id} acerto={acerto} hoje={dados.loja.hoje} aoFechar={() => setAcerto(null)} aoMudar={aoMudar} />}
    </div>
  );
}
