'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiContratos } from '@/lib/api-contratos-da-loja';
import { ehRecado, TOM_DA_FAIXA, type AcaoDoContrato, type DetalheDoContrato, type ParteDaGaveta, type RecadoDoContrato } from '@/lib/contratos-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Linhas, ParesDe, SemPartir } from '@/components/dados-da-loja/pecas';
import { BOTAO_DO_PE, Faixa as Aviso, Historico, Secao } from '@/components/financeiro/contas/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { useFocoDeVolta } from '../fiscalizacao/pecas';
import { abrirArquivo } from '../pecas';
import { APasta, AsPastas } from './a-pasta';
import { GuardarOPapel, MudarOsDados } from './guardar-contrato';
import { JanelaDaConta, JanelaDevolver, JanelaDoBoleto, JanelaResponder } from './janelas-das-contas';
import {
  JanelaCertificado, JanelaConferir, JanelaDaData, JanelaDaQueda, JanelaDesfazerReajuste, JanelaEncerrar, JanelaLembrar, JanelaTirarQueda, JanelaVoltar,
} from './janelas-das-datas';
import { MandarRecado } from './mandar-recado';
import { ORecado } from './o-recado';
import { NO_ALTO, type DaJanela } from './pecas';

// A GAVETA DE UM CONTRATO (protótipo `mockups/regem-caixa-e-contratos.html`, "Contratos"): a próxima data e o que ela decide, o que o papel diz, a conta quando há uma, os
// recados que saíram e o que aconteceu. As frases e o que dá para fazer vêm prontos do servidor. Nada aqui assina, renova, transfere ou paga: cada recado sai só com
// "enviar" e o número, e o papel, só com o PIN.

type Estado = { tipo: 'carregando' } | { tipo: 'erro' | 'fora'; msg: string } | { tipo: 'pronto'; d: DetalheDoContrato; velha: string | null };
type Aberta = { o: AcaoDoContrato | 'papel' } | { o: 'recado'; qual: RecadoDoContrato } | { o: 'tirar'; quedaId: string } | null;

/** O que arruma o cadastro fica no fim da gaveta. No pé, só o que o contrato pede agora. */
const DE_ARRUMAR: readonly AcaoDoContrato[] = ['data', 'mudar', 'desfazer_reajuste', 'encerrar'];

export function GavetaDoContrato({ id, aoIrAoAdvogado, aoFechar, aoMudar }: DaJanela & { id: string; aoIrAoAdvogado?: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [aberta, setAberta] = useState<Aberta>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    // Quem já está na tela continua nela enquanto a leitura nova não chega: a janela aberta não se desfaz.
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiContratos.abrir(id),
      (d) => setEstado({ tipo: 'pronto', d, velha: null }),
      (e) => {
        if (e instanceof ApiError && [403, 404, 409].includes(e.status)) return setEstado({ tipo: 'fora', msg: handleApiError(e, 'Este contrato não está mais aqui.') });
        const msg = handleApiError(e, 'Não consegui abrir este contrato agora.');
        setEstado((antes) => (antes.tipo === 'pronto' ? { ...antes, velha: msg } : { tipo: 'erro', msg }));
      },
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  const vouAgir = useFocoDeVolta(NO_ALTO, estado);
  const mudou = () => {
    vouAgir();
    carregar();
    aoMudar();
  };
  const d = estado.tipo === 'pronto' ? estado.d : null;
  const fechar = () => setAberta(null);
  const janela = d && { d, aoFechar: fechar, aoMudar: mudou };
  const agir = (a: AcaoDoContrato) => setAberta(ehRecado(a) && a !== 'devolver' ? { o: 'recado', qual: a } : { o: a });
  const acoes = d?.gaveta.acoes ?? [];
  const doPe = acoes.filter((a) => a.principal || !DE_ARRUMAR.includes(a.acao));
  const deArrumar = acoes.filter((a) => !doPe.includes(a));
  const papel = d?.preencher?.papel ?? null;
  const semPapel = !!d?.preencher && !papel && !d.encerrado;

  return (
    <>
      <Gaveta
        titulo={d?.nome ?? 'O contrato'}
        aoFechar={aoFechar}
        fecharNoFundo
        rodape={
          <>
            {doPe.map((a) => (
              <Button key={a.acao} type="button" variant={a.principal ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => agir(a.acao)}>
                {a.nome}
              </Button>
            ))}
            <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
              Fechar
            </Button>
          </>
        }
      >
        {estado.tipo === 'carregando' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo o contrato…
            </p>
            <SkeletonList rows={4} />
          </div>
        )}
        {(estado.tipo === 'erro' || estado.tipo === 'fora') && (
          <Aviso tom={estado.tipo === 'fora' ? 'aviso' : 'critico'} aoVivo>
            <p>{estado.msg}</p>
            {estado.tipo === 'erro' && (
              <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                Tentar de novo
              </Button>
            )}
          </Aviso>
        )}
        {estado.tipo === 'pronto' && d && (
          <div className="space-y-5" data-contrato={d.tipo}>
            {estado.velha && (
              <Aviso tom="aviso" aoVivo>
                <p>{estado.velha} O que você vê é da leitura de antes.</p>
                <Button type="button" size="sm" variant="outline" className="mt-2" onClick={carregar}>
                  Tentar de novo
                </Button>
              </Aviso>
            )}
            <p id={NO_ALTO} tabIndex={-1} className={`break-words text-sm outline-none ${texto2}`}>
              {d.loja}
            </p>
            <Faixa tom={TOM_DA_FAIXA[d.gaveta.topo.tom]} titulo={d.gaveta.topo.frase}>
              <span className="block break-words">
                <SemPartir texto={d.gaveta.topo.detalhe} />
              </span>
            </Faixa>
            {d.gaveta.partes.map((p) => (
              <AParte key={p.titulo} p={p} d={d} aoTirar={(quedaId) => setAberta({ o: 'tirar', quedaId })} />
            ))}
            {(papel || semPapel) && (
              <Secao titulo="O papel">
                {papel?.temArquivo ? (
                  <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => void abrirArquivo(papel.id, d.nome)}>
                    Ver o papel
                  </Button>
                ) : papel ? (
                  <p className="text-sm">O papel está em Papéis e prazos, sem a foto.</p>
                ) : (
                  <div className="space-y-2 text-sm">
                    <p>Este contrato está sem o papel guardado.</p>
                    <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={() => setAberta({ o: 'papel' })}>
                      Guardar o papel
                    </Button>
                  </div>
                )}
              </Secao>
            )}
            {d.recados.length > 0 && (
              <Secao titulo="Os recados">
                <div className="space-y-5">
                  {d.recados.map((r) => (
                    <ORecado key={r.envio.id} r={r} aoMudar={mudou} />
                  ))}
                </div>
              </Secao>
            )}
            {d.pastas.length > 0 && (
              <Secao titulo="A pasta do advogado">
                <AsPastas contratoId={d.id} pastas={d.pastas} aoMudar={mudou} />
              </Secao>
            )}
            {d.historia.length > 0 && (
              <Secao titulo="O que aconteceu">
                <Historico itens={d.historia.map((h) => ({ texto: h.frase, quem: h.quem, quando: h.quando }))} />
              </Secao>
            )}
            {deArrumar.length > 0 && (
              <Secao titulo="Arrumar o contrato">
                <div className="flex flex-wrap gap-2">
                  {deArrumar.map((a) => (
                    <Button key={a.acao} type="button" variant={a.acao === 'encerrar' ? 'ghost' : 'outline'} className={BOTAO_DO_PE} onClick={() => agir(a.acao)}>
                      {a.nome}
                    </Button>
                  ))}
                </div>
              </Secao>
            )}
          </div>
        )}
      </Gaveta>

      {janela && aberta?.o === 'conferir' && <JanelaConferir {...janela} />}
      {janela && aberta?.o === 'data' && <JanelaDaData {...janela} />}
      {janela && aberta?.o === 'lembrar' && <JanelaLembrar {...janela} />}
      {janela && aberta?.o === 'certificado_chegou' && <JanelaCertificado {...janela} />}
      {janela && aberta?.o === 'queda' && <JanelaDaQueda {...janela} />}
      {janela && aberta?.o === 'tirar' && <JanelaTirarQueda {...janela} quedaId={aberta.quedaId} />}
      {janela && aberta?.o === 'encerrar' && <JanelaEncerrar {...janela} />}
      {janela && aberta?.o === 'voltar' && <JanelaVoltar {...janela} />}
      {janela && aberta?.o === 'desfazer_reajuste' && <JanelaDesfazerReajuste {...janela} />}
      {janela && aberta?.o === 'reajuste' && <JanelaDoBoleto {...janela} aoEscrever={() => setAberta({ o: 'recado', qual: 'boleto' })} />}
      {janela && aberta?.o === 'conta' && <JanelaDaConta {...janela} />}
      {janela && aberta?.o === 'responder' && <JanelaResponder {...janela} />}
      {janela && aberta?.o === 'devolver' && <JanelaDevolver nome={d.nome} aoFechar={fechar} aoEscrever={() => setAberta({ o: 'recado', qual: 'devolver' })} />}
      {janela && aberta?.o === 'mudar' && <MudarOsDados {...janela} />}
      {janela && aberta?.o === 'papel' && <GuardarOPapel {...janela} />}
      {janela && aberta?.o === 'pasta' && <APasta {...janela} aoIrAoAdvogado={aoIrAoAdvogado} />}
      {janela && aberta?.o === 'recado' && <MandarRecado chave={aberta.qual} buscar={() => apiContratos.recado(d.id, aberta.qual)} aoFechar={fechar} aoMudar={mudou} />}
    </>
  );
}

function AParte({ p, d, aoTirar }: { p: ParteDaGaveta; d: DetalheDoContrato; aoTirar: (quedaId: string) => void }) {
  // As quedas da tabela são as mesmas de `d.quedas`, na mesma ordem: cada uma ganha o "Tirar" dela.
  const quedas = p.tabela && p.tabela.linhas.length === d.quedas.length ? d.quedas : null;
  return (
    <Secao titulo={p.titulo}>
      <div className="space-y-3 text-sm">
        {p.texto && (
          <p className="break-words">
            <SemPartir texto={p.texto} />
          </p>
        )}
        {!!p.linhas?.length && <ParesDe linhas={p.linhas} />}
        {p.tabela && quedas && (
          <Linhas
            rotulo={p.tabela.legenda}
            itens={p.tabela.linhas.map(([dia, das, ate], i) => ({
              chave: quedas[i].id,
              titulo: dia,
              texto: `Das ${das} às ${ate}`,
              lado: (
                <Button type="button" size="sm" variant="outline" aria-label={`Tirar a queda: ${dia}, das ${das} às ${ate}`} onClick={() => aoTirar(quedas[i].id)}>
                  Tirar
                </Button>
              ),
            }))}
          />
        )}
        {p.tabela && !quedas && <Linhas rotulo={p.tabela.legenda} itens={p.tabela.linhas.map(([um, ...resto], i) => ({ chave: String(i), titulo: um, texto: resto.join(', '), lado: null }))} />}
        {!!p.itens?.length && (
          <ul className="list-disc space-y-1 pl-5">
            {p.itens.map((i) => (
              <li key={i} className="break-words">
                <SemPartir texto={i} />
              </li>
            ))}
          </ul>
        )}
        {p.nota && (
          <p className={`break-words text-xs ${texto2}`}>
            <SemPartir texto={p.nota} />
          </p>
        )}
      </div>
    </Secao>
  );
}
