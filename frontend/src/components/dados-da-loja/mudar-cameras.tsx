'use client';

import { useEffect, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import {
  cameraEmBranco, corpoDasCameras, DE_FORA, DESDE_SEMPRE, faltaNasCameras, formDasCameras, guardadoAte, LUGARES, LUGARES_DA_PLACA, MAX_CAMERAS, MAX_DE_QUEM_VE, noAlto, O_SOM, pedeNome, placasNaTela,
  type CameraNoForm, type CamerasDaLoja, type FormDasCameras, type LugarDaPlaca, type QuemNoForm,
} from '@/lib/cameras-da-loja';
import { PEDE_RELER, soNumeros } from '@/lib/dados-da-loja';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { BOTAO_DO_PE, Faixa, Marca, Secao } from '@/components/financeiro/contas/pecas';
import { Campo, CampoDoDia, Escolhas, ligado, useEnvio, type DoDialogo } from './pecas';

// "MUDAR" AS CÂMERAS DE UMA LOJA (CD-8 e CD-9): onde tem, quem vê, a placa, quantos dias o gravador guarda, o som e o aviso que a equipe confirmou. A loja
// inteira vai de uma vez, com a versão que a pessoa viu. O que ela não sabe fica em branco e aparece em "Para acertar", nunca com um valor inventado.
//
// Nenhum campo pede a imagem, o endereço da câmera nem a senha do gravador; o servidor recusa quem escrever isso num texto.

/** Por onde a pessoa entrou: o campo que faltava recebe o foco. */
export type Comeco = 'tudo' | 'tem' | 'onde' | 'quem' | 'guarda' | 'som';
const FORMULARIO = 'cameras-mudar';

function comoAbre(loja: CamerasDaLoja, comeco: Comeco): FormDasCameras {
  const f = formDasCameras(loja);
  const pedeUma = (comeco === 'tem' || comeco === 'onde') && !f.cameras.length;
  return { ...f, tem: comeco === 'tem' ? true : f.tem, cameras: pedeUma ? [cameraEmBranco(uuid())] : f.cameras };
}

export function MudarCameras({ loja, comeco, aoFechar, aoMudar }: DoDialogo & { loja: CamerasDaLoja; comeco: Comeco }) {
  const [f, setF] = useState<FormDasCameras>(() => comoAbre(loja, comeco));
  const [tentou, setTentou] = useState(false);
  // O que foi escolhido na lista e ainda não entrou: guardar assim perderia a escolha sem dizer.
  const [quemEscolhido, setQuemEscolhido] = useState('');
  const [placaEscolhida, setPlacaEscolhida] = useState<LugarDaPlaca | ''>('');
  /** Outra pessoa mudou esta loja: o que foi escrito aqui continua na tela até a pessoa decidir. */
  const [mudou, setMudou] = useState(false);
  const envio = useEnvio({ aoFechar, aoMudar });
  // A peça que acabou de entrar ou de sair: o foco vai para o campo dela depois do desenho.
  const [foco, setFoco] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (foco) document.getElementById(foco.id)?.focus();
  }, [foco]);

  const mudar = (campos: Partial<FormDasCameras>) => setF((a) => ({ ...a, ...campos }));
  const naCamera = (chave: string, campos: Partial<CameraNoForm>) => setF((a) => ({ ...a, cameras: a.cameras.map((c) => (c.chave === chave ? { ...c, ...campos } : c)) }));
  const outraCamera = () => {
    const nova = cameraEmBranco(uuid());
    mudar({ cameras: [...f.cameras, nova] });
    setFoco({ id: `camera-${nova.chave}-lugar` });
  };
  const tirarCamera = (chave: string) => {
    mudar({ cameras: f.cameras.filter((c) => c.chave !== chave) });
    setFoco({ id: 'cameras-outra' });
  };
  const acrescentarQuem = () => {
    if (!quemEscolhido) return;
    const daEquipe = loja.opcoes.equipe.find((p) => p.id === quemEscolhido);
    const deFora = DE_FORA.find((x) => x.v === quemEscolhido);
    const chave = uuid();
    if (daEquipe) mudar({ quem: [...f.quem, { chave, id: null, papel: 'equipe', nome: daEquipe.nome, colaboradorId: daEquipe.id }] });
    else if (deFora) mudar({ quem: [...f.quem, { chave, id: null, papel: deFora.v, nome: '', colaboradorId: null }] });
    setQuemEscolhido('');
    setFoco({ id: deFora ? `quem-${chave}-nome` : 'cameras-quem-ve' });
  };
  const tirarQuem = (chave: string) => {
    mudar({ quem: f.quem.filter((q) => q.chave !== chave) });
    setFoco({ id: 'cameras-quem-ve' });
  };
  const placaEm = (lugar: LugarDaPlaca, postaEm: string) => mudar({ placas: [...f.placas.filter((p) => p.lugar !== lugar), { lugar, postaEm }] });
  const acrescentarPlaca = () => {
    if (!placaEscolhida) return;
    placaEm(placaEscolhida, '');
    setPlacaEscolhida('');
    setFoco({ id: `placa-${placaEscolhida}` });
  };

  const naLista = 'Toque em "Acrescentar" para pôr na lista.';
  const falta: Record<string, string> = { ...faltaNasCameras(f, loja.hoje), ...(f.tem && quemEscolhido ? { quem: naLista } : {}), ...(f.tem && placaEscolhida ? { placa: naLista } : {}) };
  const erro = tentou ? falta : {};
  const guardar = () => {
    setTentou(true);
    setMudou(false);
    if (Object.keys(falta).length) return envio.setErro('Confira os campos marcados.');
    void envio.mandar(
      () => apiDados.mudarCameras(corpoDasCameras(f, loja.id, loja.versao)),
      () => {
        toast.success(guardadoAte(loja.deNovo));
        aoMudar();
        aoFechar();
      },
      (e: ApiError) => {
        if (!e.code || !PEDE_RELER.has(e.code)) return false;
        setMudou(true);
        envio.setErro(`${handleApiError(e)} O que você escreveu continua aqui.`);
        return true;
      },
    );
  };

  const placas = placasNaTela(f);
  const semPlaca = LUGARES_DA_PLACA.filter((l) => !placas.some((p) => p.lugar === l.v));
  const jaVe = (id: string) => f.quem.some((q) => q.colaboradorId === id || (q.papel !== 'equipe' && q.papel === id));
  const [daEquipe, deFora] = [loja.opcoes.equipe.filter((p) => !jaVe(p.id)), DE_FORA.filter((x) => !jaVe(x.v))];
  const tinha = loja.estado.cameras.length + loja.estado.placas.length + loja.estado.quem.length > 0;

  return (
    <Gaveta
      titulo={`As câmeras da ${loja.nome}`}
      media
      aoFechar={aoFechar}
      rodape={
        <>
          {envio.erro && (
            <div className="w-full">
              <Faixa tom="critico" aoVivo>
                {envio.erro}
              </Faixa>
            </div>
          )}
          {mudou && (
            <Button
              type="button"
              variant="outline"
              className={BOTAO_DO_PE}
              onClick={() => {
                aoMudar();
                aoFechar();
              }}
            >
              Ver como está agora
            </Button>
          )}
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="submit" form={FORMULARIO} className={BOTAO_DO_PE} disabled={envio.enviando}>
            {envio.enviando ? 'Um instante…' : 'Guardar'}
          </Button>
        </>
      }
    >
      <form
        id={FORMULARIO}
        className="space-y-5 text-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar();
        }}
      >
        <div className="space-y-1.5">
          <Escolhas
            legenda="Esta loja tem câmera?"
            opcoes={[
              { v: 'sim', rotulo: 'Tem' },
              { v: 'nao', rotulo: 'Não tem' },
            ]}
            valor={f.tem === null ? null : f.tem ? 'sim' : 'nao'}
            aoMudar={(v) => mudar({ tem: v === 'sim', ...(v === 'sim' && !f.cameras.length ? { cameras: [cameraEmBranco(uuid())] } : {}) })}
          />
          {erro.tem && <p className="text-xs font-semibold text-destructive">{erro.tem}</p>}
        </div>
        {f.tem === false && tinha && (
          <Faixa tom="aviso">Ao guardar, saem daqui as câmeras, as placas e quem vê. O que já foi conferido continua no histórico.</Faixa>
        )}

        {f.tem && (
          <>
            <Secao titulo="Onde tem câmera">
              <p className={texto2}>Banheiro, vestiário e provador nunca têm. O Regem não guarda a imagem, o endereço da câmera nem a senha do gravador.</p>
              {f.cameras.map((c, i) => (
                <UmaCamera key={c.chave} c={c} n={i + 1} todas={f.cameras} erro={erro} foco={i === 0 && (comeco === 'tem' || comeco === 'onde')} aoMudar={(campos) => naCamera(c.chave, campos)} aoTirar={() => tirarCamera(c.chave)} />
              ))}
              <Button id="cameras-outra" type="button" variant="outline" size="sm" disabled={f.cameras.length >= MAX_CAMERAS} onClick={outraCamera}>
                {f.cameras.length ? 'Outra câmera' : 'Acrescentar uma câmera'}
              </Button>
            </Secao>

            <Secao titulo="Quem vê as imagens">
              {f.quem.length > 0 && (
                <ul className="divide-y divide-border rounded-lg border border-border bg-card">
                  {f.quem.map((q) => (
                    <QuemVe key={q.chave} q={q} detalhe={loja.opcoes.equipe.find((p) => p.id === q.colaboradorId)?.detalhe} erro={erro[`${q.chave}-quem`]} aoEscrever={(nome) => mudar({ quem: f.quem.map((x) => (x.chave === q.chave ? { ...x, nome } : x)) })} aoTirar={() => tirarQuem(q.chave)} />
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 basis-56">
                  <Campo id="cameras-quem-ve" rotulo={f.quem.length ? 'Mais alguém vê?' : 'Quem abre as imagens?'} erro={erro.quem}>
                    <Select id="cameras-quem-ve" value={quemEscolhido} disabled={f.quem.length >= MAX_DE_QUEM_VE} data-foco-inicial={comeco === 'quem' ? '' : undefined} onChange={(e) => setQuemEscolhido(e.target.value)} {...ligado('cameras-quem-ve', { erro: erro.quem })}>
                      <option value="">Escolha</option>
                      {daEquipe.length > 0 && (
                        <optgroup label="Da equipe">
                          {daEquipe.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.detalhe ? `${p.nome}, ${p.detalhe}` : p.nome}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {deFora.length > 0 && (
                        <optgroup label="De fora">
                          {deFora.map((x) => (
                            <option key={x.v} value={x.v}>
                              {x.rotulo}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </Select>
                  </Campo>
                </div>
                <Button type="button" variant="outline" className="h-11" disabled={!quemEscolhido} onClick={acrescentarQuem}>
                  Acrescentar
                </Button>
              </div>
            </Secao>

            <Secao titulo="As placas">
              <p className={texto2}>O dia em que cada uma foi posta. Em branco: ainda não tem.</p>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {placas.map((p) => (
                  <CampoDoDia key={p.lugar} id={`placa-${p.lugar}`} rotulo={noAlto(p.lugar)} valor={p.postaEm} aoMudar={(v) => placaEm(p.lugar, v)} de={DESDE_SEMPRE} ate={loja.hoje} erro={erro[`placa-${p.lugar}`]} />
                ))}
              </div>
              {semPlaca.length > 0 && (
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-56">
                    <Campo id="cameras-placa-em" rotulo="Tem placa em mais algum lugar?" erro={erro.placa}>
                      <Select id="cameras-placa-em" value={placaEscolhida} onChange={(e) => setPlacaEscolhida(e.target.value as LugarDaPlaca | '')} {...ligado('cameras-placa-em', { erro: erro.placa })}>
                        <option value="">Escolha</option>
                        {semPlaca.map((l) => (
                          <option key={l.v} value={l.v}>
                            {l.rotulo}
                          </option>
                        ))}
                      </Select>
                    </Campo>
                  </div>
                  <Button type="button" variant="outline" className="h-11" disabled={!placaEscolhida} onClick={acrescentarPlaca}>
                    Acrescentar
                  </Button>
                </div>
              )}
            </Secao>

            <Secao titulo="O gravador">
              <Campo id="cameras-guarda" rotulo="Por quantos dias ele guarda" dica="Está no menu do gravador. Se ninguém sabe ainda, deixe em branco." erro={erro.guardaDias}>
                <Input
                  id="cameras-guarda"
                  className="max-w-28"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={3}
                  value={f.guardaDias}
                  data-foco-inicial={comeco === 'guarda' ? '' : undefined}
                  onChange={(e) => mudar({ guardaDias: soNumeros(e.target.value, 3) })}
                  {...ligado('cameras-guarda', { dica: true, erro: erro.guardaDias })}
                />
              </Campo>
              <Escolhas legenda="Ele grava o som?" opcoes={O_SOM} valor={f.som} foco={comeco === 'som'} aoMudar={(som) => mudar({ som })} />
            </Secao>

            <Secao titulo="A equipe sabe">
              <Campo id="cameras-aviso" rotulo="O aviso que a equipe confirmou" dica="Publique em Checklist & registros, e cada um confirma no celular. Depois, escolha aqui.">
                <Select id="cameras-aviso" value={f.avisoId} onChange={(e) => mudar({ avisoId: e.target.value })} {...ligado('cameras-aviso', { dica: true })}>
                  <option value="">Ainda não tem</option>
                  {loja.opcoes.avisos.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.titulo}
                    </option>
                  ))}
                </Select>
              </Campo>
            </Secao>
          </>
        )}
      </form>
    </Gaveta>
  );
}

function UmaCamera({
  c,
  n,
  todas,
  erro,
  foco,
  aoMudar,
  aoTirar,
}: {
  c: CameraNoForm;
  n: number;
  todas: readonly CameraNoForm[];
  erro: Record<string, string>;
  foco: boolean;
  aoMudar: (campos: Partial<CameraNoForm>) => void;
  aoTirar: () => void;
}) {
  const id = `camera-${c.chave}`;
  const de = (campo: string) => erro[`${c.chave}-${campo}`];
  return (
    <fieldset className="min-w-0 space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-semibold">Câmera {n}</legend>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Campo id={`${id}-lugar`} rotulo="Lugar" erro={de('lugar')}>
          <Select id={`${id}-lugar`} value={c.lugar} data-foco-inicial={foco ? '' : undefined} onChange={(e) => aoMudar({ lugar: e.target.value as CameraNoForm['lugar'] })} {...ligado(`${id}-lugar`, { erro: de('lugar') })}>
            <option value="">Escolha</option>
            {LUGARES.map((l) => (
              <option key={l.v} value={l.v}>
                {l.rotulo}
              </option>
            ))}
          </Select>
        </Campo>
        <Campo id={`${id}-mostra`} rotulo="O que ela pega" dica="Mesas e entrada. Balcão e gaveta." erro={de('mostra')}>
          <Input id={`${id}-mostra`} value={c.mostra} maxLength={80} autoComplete="off" onChange={(e) => aoMudar({ mostra: e.target.value })} {...ligado(`${id}-mostra`, { dica: true, erro: de('mostra') })} />
        </Campo>
        {pedeNome(c, todas) && (
          <Campo id={`${id}-nome`} rotulo={c.lugar === 'outro' ? 'Como a loja chama esse lugar' : 'Um nome, para não confundir'} erro={de('nome')}>
            <Input id={`${id}-nome`} value={c.nome} maxLength={40} autoComplete="off" onChange={(e) => aoMudar({ nome: e.target.value, comNome: true })} {...ligado(`${id}-nome`, { erro: de('nome') })} />
          </Campo>
        )}
      </div>
      <Marca id={`${id}-porta`} marcada={c.pegaPorta} aoMudar={(pegaPorta) => aoMudar({ pegaPorta })}>
        Ela pega a porta do banheiro, do vestiário ou do provador
      </Marca>
      <div className="flex justify-end">
        <Button type="button" variant="outline" size="sm" aria-label={`Tirar a câmera ${n}`} onClick={aoTirar}>
          Tirar
        </Button>
      </div>
    </fieldset>
  );
}

function QuemVe({ q, detalhe, erro, aoEscrever, aoTirar }: { q: QuemNoForm; detalhe: string | undefined; erro: string | undefined; aoEscrever: (nome: string) => void; aoTirar: () => void }) {
  const id = `quem-${q.chave}-nome`;
  const deFora = DE_FORA.find((x) => x.v === q.papel);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2">
      <div className="min-w-0 flex-1 basis-52">
        {deFora ? (
          <Campo id={id} rotulo={deFora.rotulo} dica={`${deFora.dica} O nome é opcional.`} erro={erro}>
            <Input id={id} value={q.nome} maxLength={60} autoComplete="off" onChange={(e) => aoEscrever(e.target.value)} {...ligado(id, { dica: true, erro })} />
          </Campo>
        ) : (
          <span className="break-words">
            <b>{q.nome}</b>
            {detalhe && <span className={`block text-xs ${texto2}`}>{detalhe}</span>}
          </span>
        )}
      </div>
      <Button type="button" variant="outline" size="sm" aria-label={`Tirar ${deFora ? deFora.rotulo.toLowerCase() : q.nome} da lista`} onClick={aoTirar}>
        Tirar
      </Button>
    </li>
  );
}
