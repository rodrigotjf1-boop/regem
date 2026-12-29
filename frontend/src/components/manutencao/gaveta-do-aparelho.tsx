'use client';

import { useId, useState } from 'react';
import { flushSync } from 'react-dom';
import { Quadro } from '@/components/cozinha/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Selo, texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Gaveta } from '@/components/ui/sobreposto';
import { GarantiaAntes, PartesDaNuvem, QuadrosDaNuvem, topoNaNuvem, useFichaNaNuvem, type FichaNaNuvem } from '@/components/manutencao-nuvem/ficha-na-nuvem';
import { abrirConserto } from '@/lib/api-cozinha';
import { apiManutencao } from '@/lib/api-manutencao';
import { NA_LOJA } from '@/lib/api-manutencao-nuvem';
import { notaCurta, TOM_NA_TELA, type TelaDoAparelho } from '@/lib/manutencao';
import { toast } from '@/lib/toast';
import type { OQueAbre } from './agenda';
import { MudarAFicha } from './formulario-do-aparelho';
import { FormularioDoServico } from './formulario-do-servico';
import { Alto, Carregando, DialogoDaFoto, LinhasDaFicha, useEnvio, useFocoNoTopo, useTela, type DaGaveta } from './pecas';

// A FICHA DE UM APARELHO (protótipo `mockups/regem-manutencao-preventiva.html`): o que se sabe dele, a garantia, o que vem aí, quando parou e
// quando voltou. Anotar que parou é de quem está na loja; mudar a ficha, do gerente e do presidente; mudar de loja, só do presidente. Na nuvem, a
// ficha tem também o que já quebrou, a conta, os orçamentos e a queda de luz (`components/manutencao-nuvem/ficha-na-nuvem.tsx`).

const ACOMPANHE = 'Acompanhe em Tarefas › Manutenção, em Pedidos.';

type Quadros = { que: 'parada' | 'conserto' | 'loja' | 'uso' | 'ficha' | 'etiqueta' | 'foto' | 'servico'; d: TelaDoAparelho };

export function GavetaDoAparelho({ id, nome, vez, aoMudar, aoFechar, voltarPara, aoAbrir }: DaGaveta & { aoAbrir: (o: OQueAbre) => void }) {
  const { l, carregar } = useTela(() => apiManutencao.aparelho(id), vez, 'Não consegui abrir a ficha agora.');
  const nuvem = useFichaNaNuvem(id, vez);
  const [quadro, setQuadro] = useState<Quadros | null>(null);
  const d = l.tipo === 'ok' ? l.v : null;
  useFocoNoTopo(d);
  const fecharQuadro = () => setQuadro(null);
  const comum = { aoFechar: fecharQuadro, aoMudar };
  // Na outra loja o aparelho é uma linha nova: a que abriu a ficha some na releitura, e o foco já fica no título da lista.
  const sair = () => {
    flushSync(aoFechar);
    document.getElementById(voltarPara)?.focus();
  };
  return (
    <>
      <Gaveta
        titulo={d?.nome ?? nome}
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            {d?.emUso && !d.conserto.aberto && (
              <Button type="button" variant={d.parado ? 'default' : 'outline'} className={BOTAO_DO_PE} onClick={() => setQuadro({ que: 'conserto', d })}>
                Abrir pedido de conserto
              </Button>
            )}
          </>
        }
      >
        {l.tipo === 'lendo' && <Carregando texto="Abrindo a ficha…" />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && (
          <div className="space-y-4">
            <Alto>
              {l.v.nomeDoTipo} · {l.v.loja.nome}
            </Alto>
            {l.velha && <Falhou msg={`${l.velha} O que está aqui é da leitura de antes.`} tentar={carregar} />}
            <Conteudo d={l.v} nuvem={nuvem} abrir={(que) => setQuadro({ que, d: l.v })} aoAbrir={aoAbrir} />
          </div>
        )}
      </Gaveta>
      {quadro?.que === 'parada' && <DialogoDaParada d={quadro.d} {...comum} />}
      {quadro?.que === 'conserto' && <DialogoDoConserto d={quadro.d} {...comum} />}
      {quadro?.que === 'loja' && <DialogoDaLoja d={quadro.d} aoMudar={aoMudar} aoFechar={fecharQuadro} aoSair={sair} />}
      {quadro?.que === 'uso' && <DialogoDoUso d={quadro.d} {...comum} />}
      {(quadro?.que === 'ficha' || quadro?.que === 'etiqueta') && <MudarAFicha d={quadro.d} naFoto={quadro.que === 'etiqueta'} {...comum} />}
      {quadro?.que === 'servico' && <FormularioDoServico aparelho={{ id: quadro.d.id, lojaId: quadro.d.loja.id }} {...comum} />}
      {quadro?.que === 'foto' && <DialogoDaFoto titulo={`Etiqueta: ${quadro.d.nome}`} endereco={quadro.d.etiqueta!} aoFechar={fecharQuadro} />}
      <QuadrosDaNuvem f={nuvem} aoMudar={aoMudar} />
    </>
  );
}

function Conteudo({ d, nuvem, abrir, aoAbrir }: { d: TelaDoAparelho; nuvem: FichaNaNuvem; abrir: (que: Quadros['que']) => void; aoAbrir: (o: OQueAbre) => void }) {
  const topo = topoNaNuvem(nuvem) ?? d.topo;
  return (
    <>
      <Faixa tom={TOM_NA_TELA[topo.tom]} titulo={topo.titulo}>
        {topo.texto}
      </Faixa>
      <GarantiaAntes f={nuvem} />
      {d.conserto.aberto && (
        <Faixa tom="info" titulo={d.conserto.aberto}>
          {ACOMPANHE}
        </Faixa>
      )}
      <Secao titulo="A ficha">
        <LinhasDaFicha linhas={d.ficha} />
        {(d.etiqueta || d.pode.mudar) && (
          <div className="flex flex-wrap gap-2">
            {d.pode.mudar && !d.etiqueta && (
              <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('etiqueta')}>
                Mandar a foto da etiqueta
              </Button>
            )}
            {d.etiqueta && (
              <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('foto')}>
                Ver a foto da etiqueta
              </Button>
            )}
            {d.pode.mudar && (
              <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('ficha')}>
                Mudar a ficha
              </Button>
            )}
          </div>
        )}
      </Secao>
      {d.emUso && (
        <Secao titulo="O que vem aí">
          {d.oQueVem.length > 0 ? (
            <ul className="divide-y divide-border">
              {d.oQueVem.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
                  <span className="min-w-0 flex-1 basis-60">
                    <b className="block break-words">{s.que}</b>
                    <span className={`block break-words ${texto2}`}>{s.proxima}</span>
                  </span>
                  <Selo tom={TOM_NA_TELA[s.tom]}>{s.nomeDaSituacao}</Selo>
                </li>
              ))}
            </ul>
          ) : (
            <p className="break-words text-sm">Nenhuma manutenção com data. O manual diz de quanto em quanto tempo?</p>
          )}
          {d.pode.mudar && (
            <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('servico')}>
              ＋ Nova manutenção
            </Button>
          )}
        </Secao>
      )}
      {!NA_LOJA && <PartesDaNuvem f={nuvem} emUso={d.emUso} aoAbrir={aoAbrir} />}
      <Secao titulo="Quando parou">
        {d.paradas.length > 0 ? (
          <ol className="divide-y divide-border">
            {d.paradas.map((x) => (
              <li key={x.id} className="py-2 text-sm">
                <b className="block break-words">
                  {x.titulo}: {x.quando.charAt(0).toLowerCase() + x.quando.slice(1)}
                </b>
                <span className={`block break-words ${texto2}`}>{x.texto}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="break-words text-sm">Nada anotado até agora.</p>
        )}
        {d.emUso && (
          <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('parada')}>
            {d.parado ? 'Voltou a funcionar' : 'Parou de funcionar'}
          </Button>
        )}
      </Secao>
      {d.pode.mudar && (
        <Secao titulo="Este aparelho">
          <div className="flex flex-wrap gap-2">
            {d.pode.mudarDeLoja && (
              <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('loja')}>
                Mudar de loja
              </Button>
            )}
            <Button type="button" className={BOTAO_DO_PE} variant="outline" onClick={() => abrir('uso')}>
              {d.emUso ? 'Tirar de uso' : 'Voltar a usar'}
            </Button>
          </div>
        </Secao>
      )}
    </>
  );
}

// ───────────────────────────────────────────── os diálogos ─────────────────────────────

interface DoQuadro {
  d: TelaDoAparelho;
  aoFechar: () => void;
  aoMudar: () => void;
}

function DialogoDaParada({ d, aoFechar, aoMudar }: DoQuadro) {
  const [campoDoDia, campoDaNota] = [useId(), useId()];
  const [dia, setDia] = useState(d.hoje);
  const [nota, setNota] = useState('');
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const guardar = () => {
    if (notaCurta(nota)) return setErro('Escreva um pouco mais na observação, ou deixe em branco.');
    void mandar((id) => apiManutencao.parada(d.id, { id, versao: d.versao, tipo: d.parado ? 'voltou' : 'parou', dia, ...(nota.trim() ? { nota: nota.trim() } : {}) }));
  };
  return (
    <Quadro titulo={d.parado ? 'Voltou a funcionar?' : 'Parou de funcionar?'} botao="Anotar" pronto={!!dia} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <p className="break-words">
        <b>{d.nome}</b>. {d.loja.nome}.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoDia}>{d.parado ? 'Desde quando funciona' : 'Desde quando está parado'}</Label>
        <Input id={campoDoDia} data-foco-inicial type="date" required max={d.hoje} className="max-w-52" value={dia} onChange={(e) => setDia(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaNota}>Observação (opcional)</Label>
        <textarea id={campoDaNota} rows={2} maxLength={300} className={AREA_DE_TEXTO} value={nota} placeholder={d.parado ? undefined : 'Exemplo: o visor está apagado'} onChange={(e) => setNota(e.target.value)} />
      </div>
      {!d.parado && <p className={`break-words ${texto2}`}>É só a anotação. Para chamar alguém, abra o pedido de conserto na ficha.</p>}
    </Quadro>
  );
}

function DialogoDoConserto({ d, aoFechar, aoMudar }: DoQuadro) {
  const [campoDoTitulo, campoDaPrioridade, campoDoTexto] = [useId(), useId(), useId()];
  const { pedido } = d.conserto;
  const [titulo, setTitulo] = useState(pedido.titulo);
  const [prioridade, setPrioridade] = useState(pedido.prioridade);
  const [descricao, setDescricao] = useState(pedido.descricao);
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  const abrir = () =>
    void mandar(
      (id) => abrirConserto(d.loja.id, { ...pedido, id, titulo: titulo.trim(), prioridade, descricao: descricao.trim() }).then(() => ({})),
      () => {
        toast.success(`Pedido aberto. ${ACOMPANHE}`);
      },
    );
  return (
    <Quadro titulo="Pedido de conserto" botao="Abrir o pedido" pronto={titulo.trim().length >= 3} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={abrir}>
      <p className="break-words">
        <b>{d.nome}</b>. {d.loja.nome}.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoTitulo}>O que é</Label>
        <Input id={campoDoTitulo} data-foco-inicial autoComplete="off" maxLength={120} value={titulo} placeholder="Exemplo: a porta não fecha direito" onChange={(e) => setTitulo(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaPrioridade}>Prioridade</Label>
        <Select id={campoDaPrioridade} className="max-w-52" value={prioridade} onChange={(e) => setPrioridade(e.target.value)}>
          <option value="normal">Normal</option>
          <option value="alta">Alta</option>
          <option value="critica">Crítica</option>
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoTexto}>O que já se sabe (opcional)</Label>
        <textarea id={campoDoTexto} rows={4} maxLength={1000} className={AREA_DE_TEXTO} value={descricao} onChange={(e) => setDescricao(e.target.value)} />
      </div>
    </Quadro>
  );
}

/** Muda de loja: a ficha e as manutenções vão junto, e o que foi anotado fica na loja de antes. A gaveta fecha: a ficha da outra loja é outra. */
function DialogoDaLoja({ d, aoFechar, aoMudar, aoSair }: DoQuadro & { aoSair: () => void }) {
  const [campoDaLoja, campoDoNome] = [useId(), useId()];
  const [lojaId, setLojaId] = useState(d.outrasLojas.length === 1 ? d.outrasLojas[0].id : '');
  const [nome, setNome] = useState('');
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = () => {
    if (nome.trim().length === 1) return setErro('Escreva o nome inteiro, ou deixe em branco.');
    void mandar(
      (id) => apiManutencao.mudarDeLoja(d.id, { id, versao: d.versao, lojaId, ...(nome.trim() ? { nome: nome.trim() } : {}) }),
      (r) => {
        toast.success(r.texto);
        aoSair();
      },
    );
  };
  return (
    <Quadro titulo="Mudar de loja" botao="Mudar" pronto={!!lojaId} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={mudar}>
      <p className="break-words">
        <b>{d.nome}</b>. Hoje em {d.loja.nome}.
      </p>
      <div className="space-y-1.5">
        <Label htmlFor={campoDaLoja}>Vai para</Label>
        <Select id={campoDaLoja} data-foco-inicial value={lojaId} onChange={(e) => setLojaId(e.target.value)}>
          {!lojaId && <option value="">Escolha a loja</option>}
          {d.outrasLojas.map((x) => (
            <option key={x.id} value={x.id}>
              {x.nome}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={campoDoNome}>Nome na outra loja (opcional)</Label>
        <Input id={campoDoNome} autoComplete="off" maxLength={60} value={nome} placeholder={d.nome} onChange={(e) => setNome(e.target.value)} />
      </div>
      <p className={`break-words ${texto2}`}>A ficha e as manutenções dele vão junto, com a data da última vez. O prazo que é regra da cidade passa a ser o da cidade de lá. O que foi anotado continua na loja de antes.</p>
    </Quadro>
  );
}

function DialogoDoUso({ d, aoFechar, aoMudar }: DoQuadro) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  // O cadastro é um só com a cozinha: na loja que mede a temperatura, sair daqui é sair das medidas.
  const naCozinha = !!d.edicao?.entraNasMedidas && d.edicao.tipos.some((t) => t.id === d.tipo && t.naCozinha);
  return (
    <Quadro
      titulo={d.emUso ? 'Tirar de uso?' : 'Voltar a usar?'}
      botao={d.emUso ? 'Tirar de uso' : 'Voltar a usar'}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar(() => apiManutencao.mudarAparelho(d.id, { versao: d.versao, emUso: !d.emUso }))}
    >
      <p className="break-words">
        <b>{d.nome}</b>. {d.loja.nome}.
      </p>
      <p className="break-words">
        {d.emUso
          ? 'As manutenções dele saem da agenda, e ninguém é avisado delas. O que foi anotado continua guardado, e dá para voltar a usar quando quiser.'
          : 'As manutenções dele voltam para a agenda, com a data contada da última vez.'}
      </p>
      {naCozinha && <p className="break-words">{d.emUso ? 'A cozinha também deixa de medir a temperatura dele.' : 'A cozinha volta a pedir a temperatura dele.'}</p>}
    </Quadro>
  );
}
