'use client';

import { useId, useRef, useState } from 'react';
import { Quadro } from '@/components/cozinha/pecas';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiManutencao } from '@/lib/api-manutencao';
import { apiManutencaoNuvem as api } from '@/lib/api-manutencao-nuvem';
import { camposDoCasoNovo, corpoDoCaso, daQueda, faltaNoCaso, type CamposDoCaso, type TelaDoCasoNovo } from '@/lib/manutencao-nuvem';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { CamposDaHora, CamposDoAparelho } from './campos-do-caso';
import { Campo, QuadroLendo, useDaNuvem, useEnvio } from './pecas';

// ABRIR UM CASO DE LUZ, pela ficha do aparelho ou pela pergunta da queda (MT-8). A hora que o servidor da loja mostrou já vem escolhida; quem lembrou
// depois, ou não tem o servidor na loja, informa a hora. Abrir o caso não manda nada a ninguém.

const TITULO = 'Queimou com a luz';
interface Props {
  de: { id: string; nome: string };
  quedaId?: string;
  aoMudar: () => void;
  aoFechar: () => void;
  aoAbrirOCaso: (id: string, nome: string) => void;
}

export function CasoNovo(p: Props) {
  const { l, carregar } = useDaNuvem(() => api.casoNovo(p.de.id), 0, 'Não consegui ver as quedas de luz agora.');
  if (l.tipo !== 'ok') return <QuadroLendo titulo={TITULO} texto="Procurando as quedas de luz…" erro={l.tipo === 'erro' ? l.msg : undefined} tentar={carregar} aoFechar={p.aoFechar} />;
  return l.v.aberto ? <JaTem {...p} aberto={l.v.aberto} /> : <Formulario {...p} d={l.v} />;
}

function JaTem({ de, aberto, aoFechar, aoAbrirOCaso }: Props & { aberto: { id: string; texto: string } }) {
  return (
    <Dialogo
      titulo={TITULO}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button
            type="button"
            data-foco-inicial
            className={BOTAO_DO_PE}
            onClick={() => {
              aoFechar();
              aoAbrirOCaso(aberto.id, de.nome);
            }}
          >
            Ver o caso
          </Button>
        </>
      }
    >
      <p className="break-words">
        <b>{de.nome}</b>. {aberto.texto}
      </p>
    </Dialogo>
  );
}

const OUTRA_HORA = 'outra';
function Formulario({ de, quedaId, d, aoMudar, aoFechar, aoAbrirOCaso }: Props & { d: TelaDoCasoNovo }) {
  const [daLista, parado] = [useId(), useId()];
  const [c, setC] = useState<CamposDoCaso>(() => camposDoCasoNovo(d, quedaId ?? null));
  // A posição na lista: a hora que veio do vigia da loja não tem id, e entra nos campos para a pessoa conferir.
  const [qual, setQual] = useState(() => {
    const i = Math.max(0, quedaId ? d.quedas.findIndex((q) => q.id === quedaId) : 0);
    return d.quedas.length ? String(i) : OUTRA_HORA;
  });
  const podeParar = d.aparelho.emUso && !d.aparelho.parado;
  const [parou, setParou] = useState(podeParar);
  const idDaParada = useRef('');
  idDaParada.current ||= uuid();
  const { enviando, erro, setErro, mandar } = useEnvio({ aoMudar, aoFechar });
  const mudar = (mais: Partial<CamposDoCaso>) => setC((antes) => ({ ...antes, ...mais }));
  const escolher = (v: string) => {
    setQual(v);
    mudar(daQueda(v === OUTRA_HORA ? null : d.quedas[Number(v)]));
  };
  const abrir = () => {
    const falta = faltaNoCaso(c);
    if (falta) return setErro(falta);
    void mandar(
      async (id) => {
        const r = await api.abrirCaso(corpoDoCaso(id, d.aparelho.id, c));
        // O caso já está aberto: a anotação de parado que falhar não o desfaz, e a tela diz.
        const naFicha = !parou
          ? ''
          : await apiManutencao.parada(d.aparelho.id, { id: idDaParada.current, versao: d.aparelho.versao, tipo: 'parou', dia: c.caiuDia }).then(
              () => '',
              (e) => (e instanceof ApiError && e.code === 'JA_ESTA_PARADO' ? '' : ' Não consegui anotar na ficha que ele está parado: anote por lá.'),
            );
        return { ...r, naFicha };
      },
      (r) => {
        if (r.naFicha) toast.error(`${r.texto}${r.naFicha}`, 9000);
        else toast.success(r.texto);
        aoAbrirOCaso(r.id, d.aparelho.nome);
      },
    );
  };
  return (
    <Quadro titulo={TITULO} botao="Abrir o caso" pronto={!!c.oQueHouve.trim()} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={abrir}>
      <p className="break-words">
        <b>{d.aparelho.nome}</b>
        {d.loja ? `. ${d.loja}.` : '.'}
      </p>
      {d.quedas.length > 0 ? (
        <Campo id={daLista} rotulo="Quando a luz caiu" dica="É quando o servidor da loja parou de dar sinal. Se foi em outra hora, escolha a última opção.">
          <Select id={daLista} data-foco-inicial value={qual} onChange={(e) => escolher(e.target.value)}>
            {d.quedas.map((q, i) => (
              <option key={`${q.caiuDia} ${q.caiuHora}`} value={String(i)}>
                {q.texto}
              </option>
            ))}
            <option value={OUTRA_HORA}>Foi em outra hora</option>
          </Select>
        </Campo>
      ) : (
        <p className="break-words">{d.semQueda}</p>
      )}
      {!c.quedaId && <CamposDaHora c={c} mudar={mudar} hoje={d.hoje} focoInicial={!d.quedas.length} />}
      <CamposDoAparelho c={c} mudar={mudar} />
      {podeParar && (
        <Marca id={parado} marcada={parou} aoMudar={setParou}>
          Anotar na ficha que ele está parado
        </Marca>
      )}
      <p className={`break-words ${texto2}`}>Nada sai daqui para a distribuidora. Depois de abrir, o texto do pedido fica pronto para você mandar.</p>
    </Quadro>
  );
}
