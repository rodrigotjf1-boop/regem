'use client';

import { useState } from 'react';
import { BOTAO_DO_PE, Faixa, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { DialogoDaFoto } from '@/components/manutencao/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { CorpoDaGaveta, Dica, Linha, LINHAS, useGaveta } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Selo } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiFotos } from '@/lib/api-padrao-por-foto';
import { DO_PONTO, faltaNaCerta, NAO_APARECE, oQueDaParaFazer, pontosEscritos, topoDaFoto, type FeitoNasFotos, type LojaDasFotos, type UmaFoto } from '@/lib/padrao-por-foto';
import { toast } from '@/lib/toast';
import { CamposDosPontos, camposDosPontos } from './campos-da-certa';
import { GuardarACerta, MandarACerta } from './guardar-a-certa';
import { Escolhas, FotoComLegenda, mudouNaFoto, SemFoto } from './pecas';

// A GAVETA DE UMA FOTO: a certa e a da tarefa, lado a lado, e ponto por ponto. A foto com gente não aparece; quem tirou está no checklist, e não
// aqui. A tela diz igual, diferente ou "não dá para ver", e nunca se a comida está boa.

const CORPO = 'fotos-uma';
type Aberto = 'mandar' | 'certo' | 'outra' | 'trocar' | { ver: string; titulo: string } | null;

export function GavetaDaFoto({
  id,
  lojaId,
  nome,
  lojas,
  hoje,
  podeGravar,
  voltarPara,
  aoFechar,
  aoMudar,
}: {
  id: string;
  lojaId: string;
  nome: string;
  lojas: readonly LojaDasFotos[];
  hoje: string;
  podeGravar: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
}) {
  const { estado, g, carregar } = useGaveta(() => apiFotos.uma(id, lojaId), 'Não consegui abrir esta foto agora. Ela continua guardada no checklist.');
  const [aberto, setAberto] = useState<Aberto>(null);
  const fechar = () => setAberto(null);
  const reler = () => {
    carregar();
    aoMudar();
  };
  const mudou = (e: ApiError) => mudouNaFoto(e, { aoFechar: fechar, reler });
  const gravou = (r: FeitoNasFotos) => {
    fechar();
    toast.success(r.feito);
    reler();
  };
  const faz = g && podeGravar ? oQueDaParaFazer(g) : null;
  const doQuadro = { voltarPara: CORPO, aoFechar: fechar, aoGravar: gravou, aoErro: mudou };
  const loja = lojas.find((l) => l.id === lojaId);

  return (
    <>
      <Gaveta
        titulo={g?.nome ?? nome}
        aoFechar={aoFechar}
        fecharNoFundo
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {faz?.certo && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('certo')}>
                Está certo assim
              </Button>
            )}
            {faz?.mandar && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('mandar')}>
                Mandar a certa
              </Button>
            )}
            {faz?.outra && (
              <Button type="button" className={BOTAO_DO_PE} onClick={() => setAberto('outra')}>
                Pedir outra
              </Button>
            )}
            {faz?.trocar && (
              <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberto('trocar')}>
                Trocar a foto certa
              </Button>
            )}
          </>
        }
      >
        <CorpoDaGaveta estado={estado} lendo="Abrindo a foto" tentar={carregar}>
          {(f) => (
            <div id={CORPO} tabIndex={-1} className="space-y-4 focus:outline-none" data-foto>
              <p className="break-words text-sm">
                {f.loja}, {f.quando.charAt(0).toLowerCase() + f.quando.slice(1)}, às {f.hora}
              </p>
              <OAlto f={f} />
              <Secao titulo="Lado a lado">
                <div className="grid grid-cols-2 gap-3">
                  <FotoComLegenda url={f.certa.url} legenda={`A certa, de ${f.certa.desde}`} aoAbrir={() => setAberto({ ver: f.certa.url, titulo: `A certa, de ${f.certa.desde}` })} />
                  {f.foto ? (
                    <FotoComLegenda url={f.foto} legenda={daFoto(f, hoje)} aoAbrir={() => setAberto({ ver: f.foto!, titulo: daFoto(f, hoje) })} />
                  ) : (
                    <SemFoto>{NAO_APARECE[f.porQueNaoAparece ?? 'sem_saber']}</SemFoto>
                  )}
                </div>
              </Secao>
              {f.oQue.length > 0 && (
                <Secao titulo="Ponto por ponto">
                  <ul className={LINHAS}>
                    {f.oQue.map((p) => (
                      <Linha key={p.ponto} titulo={p.ponto}>
                        <Selo tom={DO_PONTO[p.resposta].tom}>{DO_PONTO[p.resposta].rotulo}</Selo>
                      </Linha>
                    ))}
                  </ul>
                </Secao>
              )}
              <Secao titulo="De onde veio">
                <Pares>
                  <Par rotulo="Checklist">{f.tarefa}</Par>
                  <Par rotulo="Quem tirou">Está no checklist, e não aqui</Par>
                </Pares>
                {f.pedida && <Dica>É a foto que pediram no lugar de outra.</Dica>}
                {!f.agora && <Dica>Esta tarefa não tem mais foto certa.</Dica>}
              </Secao>
            </div>
          )}
        </CorpoDaGaveta>
      </Gaveta>
      {g?.agora && aberto === 'mandar' && <MandarACerta certa={g.agora} faltam={g.faltam} antesDoTurno={loja?.antesDoTurno ?? null} {...doQuadro} />}
      {g?.agora && aberto === 'trocar' && <GuardarACerta lojas={lojas} lojaInicial={lojaId} certa={g.agora} {...doQuadro} />}
      {g && aberto === 'outra' && <PedirOutra f={g} {...doQuadro} />}
      {g && aberto === 'certo' && <EstaCertoAssim f={g} {...doQuadro} />}
      {aberto && typeof aberto === 'object' && <DialogoDaFoto titulo={aberto.titulo} endereco={aberto.ver} aoFechar={fechar} />}
    </>
  );
}

const daFoto = (f: UmaFoto, hoje: string): string => `A de ${f.dia === hoje ? 'hoje' : `${f.dia.slice(8, 10)}/${f.dia.slice(5, 7)}`}`;

function OAlto({ f }: { f: UmaFoto }) {
  const topo = topoDaFoto(f);
  return (
    <Faixa tom={topo.tom} titulo={topo.titulo}>
      {topo.texto}
    </Faixa>
  );
}

type DoQuadro = { f: Pick<UmaFoto, 'id' | 'lojaId' | 'nome'>; voltarPara: string; aoFechar: () => void; aoGravar: (r: FeitoNasFotos) => void; aoErro: (e: ApiError) => boolean };

/** Uma tarefa de hoje, uma só por foto: dois toques, ou duas pessoas, chegam à mesma. */
export function PedirOutra({ f, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro) {
  const envio = useEnvio();
  return (
    <QuadroDoEnvio
      titulo="Pedir outra foto"
      confirmar="Pedir"
      pronto
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => void envio.mandar({ foto: f.id }, () => apiFotos.pedirOutra(f.id, { lojaId: f.lojaId }), aoGravar, aoErro)}
    >
      <p className="break-words font-semibold">{f.nome}</p>
      <p className="break-words" tabIndex={-1} data-foco-inicial>
        Quem está no turno recebe o pedido na tarefa.
      </p>
    </QuadroDoEnvio>
  );
}

function EstaCertoAssim({ f, voltarPara, aoFechar, aoGravar, aoErro }: DoQuadro & { f: UmaFoto }) {
  const envio = useEnvio();
  const [porque, setPorque] = useState<'leu_errado' | 'mudou' | ''>('');
  const [pontos, setPontos] = useState(() => camposDosPontos(f.agora?.pontos ?? f.oQue.map((p) => p.ponto)));
  const falta = porque === 'mudou' ? faltaNaCerta({ pontos }) : porque ? null : 'Escolha um.';
  const enviar = () => {
    if (falta) return;
    if (porque === 'leu_errado') return void envio.mandar({ foto: f.id, porque }, () => apiFotos.leuErrado(f.id, { lojaId: f.lojaId }), aoGravar, aoErro);
    const corpo = { lojaId: f.lojaId, pontos: pontosEscritos(pontos), versao: f.agora?.versao ?? 0 };
    void envio.mandar({ ...corpo, foto: f.id, porque }, (pedido) => apiFotos.mudouOJeito(f.id, { ...corpo, id: pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Está certo assim" confirmar="Salvar" pronto={!falta} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <Escolhas
        rotulo="Por quê"
        foco
        opcoes={[
          { v: 'leu_errado', rotulo: 'Ele leu errado', ajuda: 'Não aviso desta foto.' },
          // A foto que não aparece (tinha gente) não serve de foto certa: o servidor também recusa.
          ...(f.foto ? [{ v: 'mudou' as const, rotulo: 'O jeito mudou', ajuda: 'Esta vira a foto certa.' }] : []),
        ]}
        valor={porque}
        aoMudar={setPorque}
      />
      {porque === 'mudou' && (
        <>
          <Dica>Confira os pontos: as próximas fotos são comparadas com esta.</Dica>
          <CamposDosPontos pontos={pontos} aoMudar={setPontos} />
        </>
      )}
      {!f.foto && <Dica>Para trocar a foto certa, tire uma nova, sem gente.</Dica>}
    </QuadroDoEnvio>
  );
}
