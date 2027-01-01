'use client';

import { useState } from 'react';
import { Eye } from 'lucide-react';
import { Bloco } from '@/components/conciliacao/quadro';
import { temPermissao } from '@/components/cozinha/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { LinhaDoQuadro } from '@/components/lucro/pecas';
import { DE_NOVO_MS, useTela } from '@/components/manutencao/pecas';
import { SemLinha } from '@/components/salao/lista-das-placas';
import { BotaoDaLinha, Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, TituloLista, type Situacao } from '@/components/ui/lista';
import { ApiError, getCategoria } from '@/lib/api';
import { apiCamerasDoFarol } from '@/lib/api-caixa-conferido';
import {
  DA_CAMERA, DEPOIS_DA_PLACA, oCanal, oQueConfere, oQuePedemAsCameras, recadoDoFarol, SITUACOES_DA_CAMERA, type CameraNaTela, type CamerasDoFarol, type PedeDasCameras, type RecadoDoFarol,
} from '@/lib/recorte-do-caixa';
import { ComoAcertarORelogio, PedirAManutencao } from './dialogos-da-camera';
import { GavetaDaCamera } from './gaveta-da-camera';
import { useRelerComOFoco } from './pecas';

// CONFIGURAÇÕES › DADOS E CÂMERAS › CÂMERAS › COMO ELAS ESTÃO AGORA (protótipo `mockups/regem-camera-e-foto.html`, "As câmeras"; OL-5): o que cada uma
// confere, a que está sem imagem ou sem gravar, a de relógio errado e a sem placa, pelo que o Farol viu. Mora na tela de todos: sem o recurso, ou quando a leitura
// falha, o resto da tela continua igual. Do que é do caixa, o servidor não manda nada ao gerente.

const ID = 'cameras-agora';
const TITULO = 'Como elas estão agora';
const SITUACOES: Situacao<CameraNaTela>[] = SITUACOES_DA_CAMERA.map((s) => ({
  rotulo: DA_CAMERA[s].rotulo, filtro: (c) => c.situacao === s, tom: s === 'parada' || s === 'nao_grava' ? 'critico' : s === 'relogio' || s === 'placa' ? 'aviso' : undefined,
}));
/** O recurso não existe nesta instalação, ou as câmeras não são desta pessoa: o bloco some. */
const naoEDaqui = (e: unknown): boolean => e instanceof ApiError && (e.status === 404 || e.status === 403);

type Aberto = { o: 'ver' | 'manutencao' | 'relogio'; id: string } | null;

export function AsCameras({ lojaId, temCamera, versao, baixandoAPlaca, aoBaixarAPlaca }: {
  lojaId: string;
  temCamera: boolean;
  /** A versão do que a loja contou: mudou uma placa, as câmeras leem de novo. */
  versao: number;
  baixandoAPlaca: boolean;
  aoBaixarAPlaca: () => void;
}) {
  const buscar = (): Promise<CamerasDoFarol | null> =>
    apiCamerasDoFarol.ver(lojaId).catch((e) => {
      if (naoEDaqui(e)) return null;
      throw e;
    });
  const { l, carregar } = useTela(buscar, versao, 'Não consegui ver como as câmeras estão agora.', DE_NOVO_MS);
  const [aberto, setAberto] = useState<Aberto>(null);
  const d = l.tipo === 'ok' ? l.v : null;
  const reler = useRelerComOFoco(d, ID, carregar);
  if (l.tipo === 'lendo') return null;
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  if (!d || (!temCamera && !d.cameras.length)) return null;

  const recado = recadoDoFarol(d, getCategoria() === 'presidente');
  const oRecado = recado && <ORecado recado={recado} tentar={carregar} />;
  const fechar = () => setAberto(null);
  // A lista relê de minuto em minuto: a gaveta mostra a câmera de agora, e fecha se ela saiu do Farol.
  const aCamera = aberto && d.cameras.find((c) => c.id === aberto.id);
  return (
    <section aria-labelledby={ID} className="space-y-4 border-t border-border pt-5" data-cameras-agora>
      {d.cameras.length > 0 ? (
        <ALista d={d} aoAbrir={(c) => setAberto({ o: 'ver', id: c.id })}>
          {l.velha && (
            <Card className="p-4">
              <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />
            </Card>
          )}
          {oRecado}
          <OQuePedem cameras={d.cameras} baixando={baixandoAPlaca} aoAbrir={setAberto} aoBaixarAPlaca={aoBaixarAPlaca} />
        </ALista>
      ) : (
        <>
          <h2 id={ID} tabIndex={-1} className="font-display text-xl font-bold outline-none">
            {TITULO}
          </h2>
          {oRecado ?? <Dica>O Farol desta loja ainda não tem câmera.</Dica>}
        </>
      )}

      {aCamera && aberto?.o === 'ver' && <GavetaDaCamera c={aCamera} guardaDias={d.guardaDias} voltarPara={ID} aoFechar={fechar} aoAbrir={(o) => setAberto({ o, id: aCamera.id })} />}
      {aCamera && aberto?.o === 'relogio' && <ComoAcertarORelogio c={aCamera} voltarPara={ID} aoFechar={fechar} />}
      {aCamera && aberto?.o === 'manutencao' && (
        <PedirAManutencao
          c={aCamera}
          loja={d.loja}
          voltarPara={ID}
          aoFechar={fechar}
          aoPedir={() => {
            fechar();
            reler();
          }}
        />
      )}
    </section>
  );
}

function ORecado({ recado, tentar }: { recado: RecadoDoFarol; tentar: () => void }) {
  return (
    <Faixa tom={recado.tom} titulo={recado.titulo}>
      <span className="block break-words">{recado.texto}</span>
      {recado.deNovo && (
        <Button type="button" size="sm" variant="outline" className="mt-2" onClick={tentar}>
          Tentar de novo
        </Button>
      )}
    </Faixa>
  );
}

const CHAVE = (p: PedeDasCameras): string => `${p.o}-${p.cameras.map((c) => c.id).join('-')}`;
/** O que espera alguém, na ordem do que se perde. Com tudo em dia, o quadro diz isso. */
function OQuePedem({ cameras, baixando, aoAbrir, aoBaixarAPlaca }: { cameras: readonly CameraNaTela[]; baixando: boolean; aoAbrir: (a: Aberto) => void; aoBaixarAPlaca: () => void }) {
  const pede = oQuePedemAsCameras(cameras);
  return (
    <Bloco titulo="O que as câmeras pedem">
      {pede.length === 0 ? (
        <p className="text-sm">Nada agora.</p>
      ) : (
        <ol className="divide-y divide-border">
          {pede.map((p, i) => {
            const tom = i ? 'outline' : 'default';
            const [{ id, manutencao }] = p.cameras;
            return (
              <LinhaDoQuadro key={CHAVE(p)} n={i + 1} titulo={p.titulo} texto={p.texto}>
                {(p.o === 'parada' || p.o === 'nao_grava') && manutencao && !manutencao.pedida && temPermissao('manutencao') && (
                  <BotaoDaLinha rotulo="Pedir a manutenção" de={p.titulo} tom={tom} aoClicar={() => aoAbrir({ o: 'manutencao', id })} />
                )}
                {p.o === 'relogio' && <BotaoDaLinha rotulo="Como acertar" de={p.titulo} tom={tom} aoClicar={() => aoAbrir({ o: 'relogio', id })} />}
                {p.o === 'placa' && <BotaoDaLinha rotulo={baixando ? 'Baixando…' : 'Baixar a placa'} de={p.titulo} tom={tom} ocupado={baixando} aoClicar={aoBaixarAPlaca} />}
              </LinhaDoQuadro>
            );
          })}
        </ol>
      )}
      {pede.some((p) => p.o === 'placa') && <Dica>{DEPOIS_DA_PLACA}</Dica>}
    </Bloco>
  );
}

const textoDaCamera = (c: CameraNaTela): string => [c.nome, oCanal(c), oQueConfere(c), DA_CAMERA[c.situacao].rotulo].filter(Boolean).join(' ');

/** A lista no modelo de sempre, com o que pede alguém entre o título e os filtros. */
function ALista({ d, aoAbrir, children }: { d: CamerasDoFarol; aoAbrir: (c: CameraNaTela) => void; children: React.ReactNode }) {
  const [busca, setBusca] = useState('');
  const [sit, setSit] = useState(-1);
  const procura = semAcento(busca.trim());
  const base = d.cameras.filter((c) => !procura || semAcento(textoDaCamera(c)).includes(procura));
  const linhas = sit < 0 ? base : base.filter(SITUACOES[sit].filtro);
  return (
    <>
      <TituloLista id={ID} titulo={TITULO} total={d.cameras.length} mostrando={linhas.length} um="câmera" varios="câmeras" extra={d.lidoEm ? `pelo Farol, ${d.lidoEm}` : undefined} />
      {children}
      <Situacoes base={base} opcoes={SITUACOES} valor={sit} aoMudar={setSit} todas={{ rotulo: 'Todas', filtro: () => true }} />
      <Filtros>
        <FiltroBusca id="cameras-busca" valor={busca} aoMudar={setBusca} placeholder="Buscar pela câmera ou pelo que ela confere" />
      </Filtros>
      {linhas.length === 0 ? (
        <SemLinha
          titulo="Nenhuma câmera com esse filtro"
          aoLimpar={() => {
            setBusca('');
            setSit(-1);
          }}
        />
      ) : (
        <ListaDados
          legenda="As câmeras da loja, o que cada uma confere, o relógio e a situação"
          linhas={linhas}
          chave={(c) => c.id}
          nome={(c) => [c.nome, oCanal(c)].filter(Boolean).join(', ')}
          colunas={[
            { titulo: 'Câmera', classe: 'min-w-36', celula: (c) => <NomeComApoio nome={c.nome} apoio={oCanal(c)} /> },
            { titulo: 'O que confere', classe: 'min-w-48', celula: (c) => <span className="break-words">{oQueConfere(c)}</span> },
            { titulo: 'Relógio', classe: 'min-w-36', celula: (c) => <span className="break-words">{c.relogio.diz}</span> },
            { titulo: 'Situação', classe: 'min-w-36', celula: (c) => <Selo tom={DA_CAMERA[c.situacao].tom}>{DA_CAMERA[c.situacao].rotulo}</Selo> },
          ]}
          acoes={() => [{ rotulo: 'Ver', icone: Eye, aoClicar: aoAbrir }]}
        />
      )}
    </>
  );
}
