'use client';

import { useId, useRef, useState } from 'react';
import { Escolha, Quadro } from '@/components/cozinha/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca } from '@/components/financeiro/contas/pecas';
import { CampoDaFoto, useFoto } from '@/components/manutencao/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Dialogo } from '@/components/ui/sobreposto';
import { abrirConserto } from '@/lib/api-cozinha';
import { apiManutencao } from '@/lib/api-manutencao';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { corpoDoConsertoAntes, corpoDoPasso, corpoDosDados, dosDados, faltaNoPasso, faltaNosDados, passoEmBranco, QUADRO_DO_PASSO, type CamposDoPasso, type PassoComQuadro, type QualTexto, type TelaDoCaso } from '@/lib/manutencao-nuvem';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { CamposDaHora, CamposDoAparelho } from './campos-do-caso';
import { Campo, ParaCopiar, useEnvio } from './pecas';

// OS DIÁLOGOS DE UM CASO DE LUZ (MT-9 a MT-11): o texto pronto, cada passo com o dia dele, o conserto antes da vistoria, a comida perdida e os dados.
// Cada um fica com o que a pessoa viu ao abrir: se alguém anotou no meio, o servidor avisa e o caso relê.

interface DoQuadro {
  d: TelaDoCaso;
  aoMudar: () => void;
  aoFechar: () => void;
}
const DoAparelho = ({ d }: { d: TelaDoCaso }) => (
  <p className="break-words">
    <b>{d.aparelho.nome}</b>
    {d.loja ? `. ${d.loja}.` : '.'}
  </p>
);

/** O que se anota depois de mandar cada texto: quem manda é a pessoa, e o caso só anda com o que ela disser. */
const DEPOIS_DE_MANDAR: Partial<Record<QualTexto, { tipo: PassoComQuadro; rotulo: string }>> = {
  pedido: { tipo: 'pedido', rotulo: 'Já pedi: anotar o protocolo' },
  ouvidoria: { tipo: 'ouvidoria', rotulo: 'Já reclamei: anotar' },
};
export function DialogoDoTexto({ d, qual, aoFechar, aoAnotar }: Omit<DoQuadro, 'aoMudar'> & { qual: QualTexto; aoAnotar: (tipo: PassoComQuadro) => void }) {
  const t = d.textos.find((x) => x.chave === qual);
  const depois = DEPOIS_DE_MANDAR[qual];
  // Só quando o caso ainda espera por isto: o pedido já anotado não se anota de novo.
  const anota = depois && d.fazer.some((f) => f.botao?.faz.que === 'passo' && f.botao.faz.tipo === depois.tipo) ? depois : null;
  return (
    <Dialogo
      titulo={t?.titulo ?? 'O texto'}
      aoFechar={aoFechar}
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          {anota && (
            <Button type="button" className={BOTAO_DO_PE} onClick={() => aoAnotar(anota.tipo)}>
              {anota.rotulo}
            </Button>
          )}
        </>
      }
    >
      {t ? <ParaCopiar rotulo="O texto" texto={t.texto} dica={t.dica} linhas={12} /> : <p className="break-words text-sm">Este texto não vale mais: o caso andou. Feche e veja o que fazer agora.</p>}
      <p className={`break-words text-sm ${texto2}`}>{d.quemManda}</p>
    </Dialogo>
  );
}

/** Um passo do caso: o que pergunta sai de `QUADRO_DO_PASSO`, conferido com a forma que o servidor aceita. */
export function DialogoDoPasso({ d, tipo, aoMudar, aoFechar }: DoQuadro & { tipo: PassoComQuadro }) {
  const q = QUADRO_DO_PASSO[tipo];
  const [doDia, daHora, doNumero, doValor, daNota] = [useId(), useId(), useId(), useId(), useId()];
  const [c, setC] = useState<CamposDoPasso>(() => passoEmBranco(d.hoje));
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<CamposDoPasso>) => setC((antes) => ({ ...antes, ...mais }));
  const f = useFoto({ mandar: apiManutencao.subirFoto, aoChegar: (r) => mudar({ fotoRef: r.url }), semFoto: q.foto?.pede ? 'Tente de novo.' : 'Dá para guardar sem ela.' });
  // Na vistoria, a foto é do papel que deixaram: sem papel, não há o que fotografar.
  const pedeFoto = q.foto && (tipo !== 'vistoria' || c.como === 'com_papel') ? q.foto : null;
  const pedeValor = d.pode.valores && !!q.valorEm?.includes(c.como);
  const guardar = () => {
    if (pedeFoto && f.foto?.indo) return setErro('A foto ainda está subindo. Espere, ou siga sem ela.');
    const campos = pedeFoto ? c : { ...c, fotoRef: null };
    const falta = faltaNoPasso(tipo, campos);
    if (falta) return setErro(falta);
    void mandar((id) => api.passo(d.id, corpoDoPasso({ id, versao: d.versao }, tipo, campos, d.pode.valores)));
  };
  return (
    <Quadro titulo={q.titulo} botao={q.botao} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <DoAparelho d={d} />
      {q.opcoes && <Escolha rotulo={q.opcoes.rotulo} opcoes={q.opcoes.lista.map((o) => ({ id: o.id, nome: o.nome, texto: o.dica }))} valor={c.como || null} aoMudar={(como) => mudar({ como })} />}
      {q.numero && (
        <Campo id={doNumero} rotulo={q.numero.rotulo}>
          <Input id={doNumero} data-foco-inicial autoComplete="off" maxLength={40} className="max-w-72 font-mono" value={c.numero} onChange={(e) => mudar({ numero: e.target.value })} />
        </Campo>
      )}
      {q.nota && (
        <Campo id={daNota} rotulo={q.nota.rotulo}>
          <textarea id={daNota} rows={3} maxLength={500} className={AREA_DE_TEXTO} value={c.nota} onChange={(e) => mudar({ nota: e.target.value })} />
        </Campo>
      )}
      {(q.dia || q.hora) && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {q.dia && (
            <Campo id={doDia} rotulo={q.dia}>
              <Input id={doDia} type="date" required min={d.dados.caiuDia} max={d.hoje} value={c.dia} onChange={(e) => mudar({ dia: e.target.value })} />
            </Campo>
          )}
          {q.hora && (
            <Campo id={daHora} rotulo={q.hora}>
              <Input id={daHora} type="time" value={c.hora} onChange={(e) => mudar({ hora: e.target.value })} />
            </Campo>
          )}
        </div>
      )}
      {pedeValor && (
        <Campo id={doValor} rotulo="Quanto veio (opcional)">
          <InputMoeda id={doValor} className="max-w-52" value={c.reais} onChange={(reais) => mudar({ reais })} />
        </Campo>
      )}
      {pedeFoto && <CampoDaFoto f={f} rotulo={pedeFoto.rotulo} indo="Mandando a foto…" dito="Foto pronta para guardar." aoTirar={() => mudar({ fotoRef: null })} />}
      {q.dica && <p className={`break-words ${texto2}`}>{q.dica}</p>}
    </Quadro>
  );
}

/** O pedido de conserto. Antes da vistoria, avisa, lembra do que guardar e deixa seguir: a anotação no caso vai no mesmo toque (MT-11). */
export function DialogoDoConsertoDoCaso({ d, aoMudar, aoFechar }: DoQuadro) {
  const [doTitulo, daPrioridade, doTexto] = [useId(), useId(), useId()];
  const { pedido, aberto, aviso, anota } = d.conserto;
  const [titulo, setTitulo] = useState(pedido.titulo);
  const [prioridade, setPrioridade] = useState<string>(pedido.prioridade);
  const [descricao, setDescricao] = useState(pedido.descricao);
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  const idDoPasso = useRef('');
  idDoPasso.current ||= uuid();
  const anotar = async (): Promise<string> => {
    if (!anota) return '';
    const r = await api.passo(d.id, corpoDoConsertoAntes(idDoPasso.current, d.versao, d.hoje));
    // Se o pedido de conserto falhar depois disto, a anotação já valeu: o caso relê por trás do quadro.
    aoMudar();
    return r.texto;
  };
  const enviar = () =>
    void mandar(
      async (id) => {
        const anotado = await anotar();
        if (!aberto) await abrirConserto(d.lojaId, { ...pedido, id, titulo: titulo.trim(), prioridade, descricao: descricao.trim() });
        return { texto: aberto ? anotado : 'Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.' };
      },
      (r) => {
        toast.success(r.texto);
      },
    );
  if (aberto && !anota)
    return (
      <Dialogo
        titulo="Pedido de conserto"
        aoFechar={aoFechar}
        rodape={
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
        }
      >
        <Faixa tom="info" titulo={aberto}>
          Acompanhe em Tarefas › Manutenção, em Pedidos.
        </Faixa>
      </Dialogo>
    );
  return (
    <Quadro
      titulo={anota ? 'Consertar antes da vistoria?' : 'Pedido de conserto'}
      botao={aberto ? 'Anotar no caso' : 'Abrir o pedido'}
      pronto={!!aberto || titulo.trim().length >= 3}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <DoAparelho d={d} />
      {aviso && (
        <Faixa tom="aviso" titulo={aviso.titulo}>
          {aviso.texto}
        </Faixa>
      )}
      {aberto ? (
        <p className="break-words">{aberto}. Eu anoto no caso que a loja vai consertar antes da vistoria.</p>
      ) : (
        <>
          <Campo id={doTitulo} rotulo="O que é">
            <Input id={doTitulo} data-foco-inicial autoComplete="off" maxLength={120} value={titulo} onChange={(e) => setTitulo(e.target.value)} />
          </Campo>
          <Campo id={daPrioridade} rotulo="Prioridade">
            <Select id={daPrioridade} className="max-w-52" value={prioridade} onChange={(e) => setPrioridade(e.target.value)}>
              <option value="normal">Normal</option>
              <option value="alta">Alta</option>
              <option value="critica">Crítica</option>
            </Select>
          </Campo>
          <Campo id={doTexto} rotulo="O que já se sabe (opcional)">
            <textarea id={doTexto} rows={4} maxLength={1000} className={AREA_DE_TEXTO} value={descricao} onChange={(e) => setDescricao(e.target.value)} />
          </Campo>
        </>
      )}
    </Quadro>
  );
}

const mesmos = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));
/** A comida perdida: linha a linha do Desperdício daqueles dias, escolhida por uma pessoa (MT-10). Nunca entra no pedido do aparelho. */
export function DialogoDaComida({ d, aoMudar, aoFechar }: DoQuadro) {
  const base = useId();
  const { comida } = d;
  const antes = new Set(comida.linhas.filter((x) => x.escolhida).map((x) => x.id));
  const [marcadas, setMarcadas] = useState<ReadonlySet<string>>(antes);
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  const marcar = (id: string, sim: boolean) => setMarcadas((v) => new Set(sim ? [...v, id] : [...v].filter((x) => x !== id)));
  if (!comida.linhas.length)
    return (
      <Dialogo
        titulo="A comida perdida"
        aoFechar={aoFechar}
        rodape={
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
        }
      >
        <p className="break-words text-sm">{comida.vazio}</p>
      </Dialogo>
    );
  return (
    <Quadro
      titulo="A comida perdida"
      botao="Guardar a escolha"
      pronto={!mesmos(antes, marcadas)}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar(() => api.mudarCaso(d.id, { versao: d.versao, comida: comida.linhas.filter((x) => marcadas.has(x.id)).map((x) => x.id) }))}
    >
      <p className="break-words">
        <b>{comida.dias}</b>. Marque o que se perdeu por causa da queda.
      </p>
      <div className="space-y-2">
        {comida.linhas.map((x) => (
          <Marca key={x.id} id={`${base}-${x.id}`} marcada={marcadas.has(x.id)} aoMudar={(sim) => marcar(x.id, sim)}>
            {x.nome}
            <span className={`block break-words font-normal ${texto2}`}>{[x.quanto, x.valor, x.quando, x.foto ? 'Com foto' : 'Sem foto'].filter(Boolean).join(' · ')}</span>
          </Marca>
        ))}
      </div>
      {comida.mais && <p className={`break-words ${texto2}`}>Há mais do que cabe aqui. Mostro as primeiras desses dias.</p>}
      <p className={`break-words ${texto2}`}>{comida.dica}</p>
    </Quadro>
  );
}

/** Corrigir o que foi dito ao abrir. A hora em que a luz caiu só muda quando foi a pessoa que informou. */
export function DialogoDosDados({ d, aoMudar, aoFechar }: DoQuadro) {
  const [c, setC] = useState(() => dosDados(d.dados));
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<typeof c>) => setC((antes) => ({ ...antes, ...mais }));
  const guardar = () => {
    const falta = faltaNosDados(d.dados, c);
    if (falta) return setErro(falta);
    const corpo = corpoDosDados(d.versao, d.dados, c);
    if (!corpo) return aoFechar();
    void mandar(() => api.mudarCaso(d.id, corpo));
  };
  return (
    <Quadro titulo="Corrigir os dados" botao="Guardar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <DoAparelho d={d} />
      <CamposDoAparelho c={c} mudar={mudar} />
      <CamposDaHora c={c} mudar={mudar} hoje={d.hoje} caiuFixo={!d.dados.mudaCaiu} />
      {!d.dados.mudaCaiu && <p className={`break-words ${texto2}`}>A hora em que a luz caiu é a do servidor da loja, e vale como prova: não se muda. A da volta, sim.</p>}
    </Quadro>
  );
}

/** Tira o último passo, ou uma foto: o que foi escrito continua guardado, e deixa de contar. */
export function DialogoDesfazerPasso({ d, passoId, oQue, foto, aoMudar, aoFechar }: DoQuadro & { passoId: string; oQue: string; foto: boolean }) {
  const { enviando, erro, mandar } = useEnvio({ aoMudar, aoFechar });
  return (
    <Quadro
      titulo={foto ? 'Tirar esta foto do caso?' : 'Desfazer o último passo?'}
      botao={foto ? 'Tirar' : 'Desfazer'}
      enviando={enviando}
      erro={erro}
      aoFechar={aoFechar}
      aoEnviar={() => void mandar((id) => api.desfazerPasso(d.id, { id, versao: d.versao, passoId }))}
    >
      <p className="break-words">
        <b>{oQue}</b>.
      </p>
      <p className="break-words">{foto ? 'Ela deixa de contar como prova.' : 'As datas voltam a contar como antes dele. Dá para anotar de novo, com o dia certo.'}</p>
    </Quadro>
  );
}
