'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiDeFora } from '@/lib/api-entregador-de-fora';
import { emReais } from '@/lib/conciliacao';
import {
  diferenca, NA_RUA, numeroDe, oCaminho, ondeQuemLeva, osPedidos, podeReclamar, PORQUES, quandoFoi, quantoFoi, quemTraz, reclamacao, topoDaCorrida, type ComoFoi, type Corrida, type Porque,
} from '@/lib/entregador-de-fora';
import { toast } from '@/lib/toast';
import { copiar, Escolhas, Quadro } from '@/components/dados-da-loja/pecas';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/preparo/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { cn } from '@/lib/utils';
import { AConta } from './gaveta-do-pedido';
import { FaixaDoTopo, Lendo, useEnvio, type DoDialogo } from './pecas';

// A GAVETA DE UMA CORRIDA: o caminho, quanto custou, o que o serviço recebeu e o que fazer agora. Cancelar e conferir são de quem cuida do
// Delivery; "Mandar de novo" só leva a pessoa a quem leva, porque outra corrida é outro preço e outra aprovação.

const DO_PASSO = { feito: 'border-ok bg-ok', ruim: 'border-destructive bg-destructive', proximo: 'border-secondary-foreground bg-card' } as const;

export function GavetaDaCorrida({ c, agora, aoMudar, aoFechar, voltarPara }: { c: Corrida; agora: string; aoMudar: () => void; aoFechar: () => void; voltarPara: string }) {
  const [aberto, setAberto] = useState<'cancelar' | 'denovo' | 'reclamar' | 'conferir' | null>(null);
  const fechar = () => setAberto(null);
  const dialogo = { c, aoMudar, aoFechar: fechar };
  const quando = quandoFoi(c, agora);
  const preco = quantoFoi(c);
  const botao = (rotulo: string, qual: NonNullable<typeof aberto>, principal = false) => (
    <Button key={qual} type="button" variant={principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setAberto(qual)}>
      {rotulo}
    </Button>
  );
  // O pedido que voltou e ainda está com a loja pode sair de novo.
  const mandarDeNovo = c.situacao === 'voltou' && c.pedidos.some((p) => p.status === 'despachado');
  const pe = [
    c.podeCancelar && !c.cancelando && botao('Cancelar a corrida', 'cancelar'),
    podeReclamar(c) && botao('Reclamar com o serviço', 'reclamar'),
    c.conferir && botao('Conferi no Portal', 'conferir', true),
    mandarDeNovo && botao('Mandar de novo', 'denovo', true),
  ].filter(Boolean);
  const d = c.centavos != null && c.taxa != null && c.cobranca === 'valor' ? diferenca(c.centavos, c.taxa) : null;

  return (
    <>
      <Gaveta titulo={osPedidos(c)} aoFechar={aoFechar} voltarPara={voltarPara} rodape={pe.length ? <>{pe}</> : undefined}>
        <div className="space-y-4 text-sm">
          <p className={`break-words ${texto2}`}>
            {c.servico}, {c.loja}. {quando.dia}, {quando.hora}
          </p>
          <FaixaDoTopo topo={topoDaCorrida(c)} />
          {c.recados.map((t) => (
            <Faixa key={t} tom="aviso">
              {t}
            </Faixa>
          ))}
          <Secao titulo="O caminho">
            <ol className="space-y-3">
              {oCaminho(c).map((p) => (
                <li key={`${p.hora}|${p.texto}`} className="flex gap-3">
                  <span aria-hidden="true" className={cn('mt-1 h-3 w-3 flex-none rounded-full border-2', DO_PASSO[p.tom])} />
                  <span className="min-w-0 break-words">
                    <b className="font-mono">{p.hora}</b>
                    <span className="block">{p.texto}</span>
                  </span>
                </li>
              ))}
            </ol>
            {NA_RUA.has(c.situacao) && c.pedidos.some((p) => p.rastreio) && (
              <p className="flex flex-wrap gap-2">
                {c.pedidos.map(
                  (p) =>
                    p.rastreio && (
                      <a key={p.id} href={p.rastreio} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                        {c.pedidos.length > 1 ? `Ver o ${numeroDe(p)} no mapa do serviço` : 'Ver no mapa do serviço'}
                      </a>
                    ),
                )}
              </p>
            )}
          </Secao>
          {(c.entregador || c.codigoDaVolta) && (
            <Secao titulo="Quem é">
              {c.entregador && (
                <p className="break-words">{quemTraz(c)}</p>
              )}
              {c.codigoDaVolta && (
                <p className="break-words">
                  Se ele trouxer o pedido de volta, peça o código <b className="font-mono">{c.codigoDaVolta}</b>.
                </p>
              )}
            </Secao>
          )}
          {preco && (
            <Secao titulo="Quanto custou">
              {d ? (
                <AConta linhas={[['A corrida', c.centavos!], ['O cliente pagou de taxa', c.taxa!], [d.rotulo === 'Sobra' ? 'Sobrou' : 'A loja pôs', d.centavos]]} />
              ) : (
                <p className="break-words">{c.cobranca === 'nada' ? 'Nada foi cobrado.' : `Até ${emReais(c.centavos!)}. A taxa do cancelamento se confere no Portal do Parceiro.`}</p>
              )}
            </Secao>
          )}
          <Secao titulo="O que o serviço recebeu">
            <p className="break-words">O endereço, o primeiro nome e o telefone do cliente.</p>
          </Secao>
          {mandarDeNovo && (
            <Secao titulo="E agora">
              <p className="break-words">Fale com o cliente antes de mandar de novo. {c.cobranca === 'valor' ? 'A corrida que voltou conta no gasto do dia. O valor final está no Portal do Parceiro.' : ''}</p>
            </Secao>
          )}
        </div>
      </Gaveta>
      {aberto === 'cancelar' && <Cancelar {...dialogo} />}
      {aberto === 'denovo' && <MandarDeNovo c={c} aoFechar={fechar} />}
      {aberto === 'reclamar' && <Reclamar c={c} aoFechar={fechar} />}
      {aberto === 'conferir' && <Conferir {...dialogo} />}
    </>
  );
}

type DaCorrida = DoDialogo & { c: Corrida };

/** Os motivos são os que o serviço aceita agora, lidos na hora. Quem diz se cancelou é ele. */
function Cancelar({ c, aoMudar, aoFechar }: DaCorrida) {
  const id = useId();
  const { l, carregar } = useLeitura(() => apiDeFora.motivos(c.id), 0, 'Não consegui ler os motivos agora.');
  const [porque, setPorque] = useState<Porque | null>(null);
  const [motivo, setMotivo] = useState('');
  const envio = useEnvio({ aoMudar, aoFechar });
  const motivos = l.tipo === 'ok' ? l.v.motivos : [];
  const escolhido = motivos.find((m) => String(m.id) === motivo) ?? null;
  const cancelar = () =>
    void envio.mandar(
      () => apiDeFora.cancelar(c.id, escolhido!.id, porque!),
      () => {
        toast.success(`Cancelamento pedido. Quem confirma é o ${c.servico}.`, 6000);
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Cancelar a corrida" botao="Cancelar a corrida" perigo pronto={!!escolhido && !!porque} envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={cancelar}>
      <p className="break-words font-semibold">{osPedidos(c)}</p>
      {l.tipo === 'lendo' && <Lendo oQue={`Lendo os motivos do ${c.servico}`} linhas={2} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      {l.tipo === 'ok' && (
        <>
          <Faixa tom={l.v.jaAceitou ? 'aviso' : 'info'}>{l.v.jaAceitou ? 'O entregador já aceitou. O serviço pode cobrar uma taxa.' : 'Nenhum entregador aceitou ainda.'}</Faixa>
          <Escolhas legenda="Por quê" opcoes={PORQUES.map((v) => ({ v, rotulo: v }))} valor={porque} aoMudar={setPorque} />
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-motivo`}>O motivo que vai ao {c.servico}</Label>
            <Select id={`${id}-motivo`} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              <option value="">Escolha</option>
              {motivos.map((m) => (
                <option key={m.id} value={String(m.id)}>
                  {m.descricao}
                </option>
              ))}
            </Select>
            <Dica>A lista é dele.</Dica>
          </div>
        </>
      )}
    </Quadro>
  );
}

/** Outra corrida é outro preço, com outra aprovação: daqui só se escolhe o caminho. */
function MandarDeNovo({ c, aoFechar }: { c: Corrida; aoFechar: () => void }) {
  const router = useRouter();
  const [quem, setQuem] = useState<'casa' | 'fora' | null>(null);
  const pedido = c.pedidos.find((p) => p.status === 'despachado') ?? c.pedidos[0];
  return (
    <Quadro
      titulo="Mandar de novo"
      botao="Continuar"
      pronto={!!quem}
      envio={{ enviando: false, erro: '' }}
      aoFechar={aoFechar}
      aoEnviar={() => router.push(quem === 'fora' ? ondeQuemLeva(pedido.id) : '/delivery')}
    >
      <p className="break-words">{osPedidos(c)}. Confirme com o cliente antes.</p>
      <Escolhas
        legenda="Quem leva"
        opcoes={[
          { v: 'casa', rotulo: 'Um da casa', dica: 'No Painel, abra o pedido e toque em "Informar quem levou".' },
          { v: 'fora', rotulo: 'Um de fora', dica: 'É outra corrida, com outro preço e outra aprovação.' },
        ]}
        valor={quem}
        aoMudar={setQuem}
      />
    </Quadro>
  );
}

function Reclamar({ c, aoFechar }: { c: Corrida; aoFechar: () => void }) {
  const id = useId();
  const texto = reclamacao(c);
  return (
    <Quadro
      titulo="Reclamar com o serviço"
      botao="Copiar"
      pronto
      envio={{ enviando: false, erro: '' }}
      aoFechar={aoFechar}
      aoEnviar={() => void copiar(texto, 'Mensagem copiada.').then((foi) => foi && aoFechar())}
    >
      <div className="space-y-1.5">
        <Label htmlFor={id}>A mensagem</Label>
        <textarea
          id={id}
          readOnly
          rows={5}
          value={texto}
          className="w-full rounded-md border border-input bg-card p-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <Dica>Copie e mande pelo atendimento do serviço, no Portal do Parceiro.</Dica>
    </Quadro>
  );
}

/** A resposta que se perdeu, ou a corrida que nunca teve fim: quem olhou no Portal diz o que houve. */
function Conferir({ c, aoMudar, aoFechar }: DaCorrida) {
  const [foi, setFoi] = useState<ComoFoi | null>(null);
  const envio = useEnvio({ aoMudar, aoFechar });
  const recebeu = c.conferir === 'recebeu';
  const opcoes: { v: ComoFoi; rotulo: string; dica?: string }[] = recebeu
    ? [
        { v: 'sim', rotulo: 'A corrida está lá', dica: 'Fica valendo, e eu acompanho.' },
        { v: 'nao', rotulo: 'Não está', dica: 'Nada foi cobrado, e o pedido volta a esperar quem leve.' },
      ]
    : [
        { v: 'entregue', rotulo: 'Foi entregue' },
        { v: 'cancelada', rotulo: 'Foi cancelada', dica: 'O valor fica a conferir.' },
      ];
  const gravar = () =>
    void envio.mandar(
      () => apiDeFora.conferir(c.id, foi!),
      () => {
        toast.success('Anotado.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="O que está no Portal do Parceiro?" botao="Guardar" pronto={!!foi} envio={envio} aoFechar={() => !envio.enviando && aoFechar()} aoEnviar={gravar}>
      <p className="break-words">{osPedidos(c)}. Procure a corrida no Portal do Parceiro, em Sob Demanda.</p>
      <Escolhas legenda="O que você viu" opcoes={opcoes} valor={foi} aoMudar={setFoi} />
    </Quadro>
  );
}
