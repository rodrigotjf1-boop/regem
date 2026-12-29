'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { soParaLer } from '@/components/cozinha/pecas';
import { alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { handleApiError } from '@/lib/api';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { enderecoCabe, type AjustesDosAlimentos, type MesesDoTreino, type QuemChama } from '@/lib/seguranca-alimentos';
import { desligada } from './pecas';

// OS AJUSTES DA EQUIPE, DOS RECOLHIDOS E DO "PASSEI MAL", em Configurações › Cozinha e alimentos (protótipo
// `mockups/regem-seguranca-dos-alimentos.html`, a aba "Ajustes"). São gravados à parte dos ajustes das medidas, que valem com a peça desligada
// e no servidor da loja: a tela junta os dois numa barra só. Só o presidente muda; o gerente lê os da loja dele.

export const BOTAO_DAS_FUNCOES = 'ajustes-funcoes-da-cozinha';
const NAO_LI = 'Não consegui ler os ajustes da equipe, dos recolhidos e do "passei mal" agora.';

/** A resposta que não é a destes ajustes não entra: os grupos dizem que não foram lidos, e o resto da tela segue. */
function certo(d: AjustesDosAlimentos): AjustesDosAlimentos {
  if (typeof d?.loja?.id !== 'string' || !Array.isArray(d.candidatos)) throw new Error(NAO_LI);
  return d;
}

export interface PecaNosAjustes {
  /** Nulo enquanto lê, quando a leitura falhou e quando a peça não existe aqui. */
  a: AjustesDosAlimentos | null;
  /** A leitura que falhou. A peça desligada não é falha. */
  msg: string;
  carregar: () => void;
  trocar: (a: AjustesDosAlimentos) => void;
}

export function useAjustesDaPeca(lojaId: string): PecaNosAjustes {
  const [a, setA] = useState<AjustesDosAlimentos | null>(null);
  const [msg, setMsg] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const carregar = useCallback(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    void ler(
      () => apiEquipe.ajustes(lojaId).then(certo),
      (d) => {
        setMsg('');
        setA(d);
      },
      (e) => setMsg(desligada(e) ? '' : handleApiError(e, NAO_LI)),
    );
  }, [ler, lojaId]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);
  const trocar = useCallback(
    (d: AjustesDosAlimentos) => {
      ler.invalidar();
      setMsg('');
      setA(d);
    },
    [ler],
  );
  return { a, msg, carregar, trocar };
}

/** Um valor em cada controle da tela. */
export const camposDaPeca = (a: AjustesDosAlimentos | null): Valores =>
  a ? { responsavel: a.responsavelId ?? '', repetir: String(a.repetir), cursoOnde: a.cursoOnde ?? '', lerAnvisa: a.lerAnvisa, quemChama: a.quemChama } : {};

/** Só o que a pessoa mudou, ou nada. */
export function corpoDaPeca(a: AjustesDosAlimentos | null, v: Valores) {
  if (!a) return null;
  const mudou = alterados(gruposDaPeca(a, () => undefined), v, camposDaPeca(a));
  if (!mudou.length) return null;
  const tem = (id: string) => mudou.includes(id);
  return {
    lojaId: a.loja.id,
    versao: a.versao,
    ...(tem('responsavel') ? { responsavelId: String(v.responsavel) || null } : {}),
    ...(tem('repetir') ? { repetir: Number(v.repetir) as MesesDoTreino } : {}),
    ...(tem('cursoOnde') ? { cursoOnde: String(v.cursoOnde).trim() || null } : {}),
    ...(tem('lerAnvisa') ? { lerAnvisa: v.lerAnvisa === true } : {}),
    ...(tem('quemChama') ? { quemChama: v.quemChama as QuemChama } : {}),
  };
}

/** O endereço escrito pela metade não vai ao servidor. */
export const problemaDoEndereco = (v: Valores): string | undefined => {
  const e = String(v.cursoOnde ?? '').trim();
  return e && !enderecoCabe(e) ? 'Cole o endereço inteiro, começando por https://.' : undefined;
};

export function gruposDaPeca(a: AjustesDosAlimentos, aoEscolherFuncoes: () => void): GrupoDeAjustes[] {
  const preso = a.podeMudar ? {} : { travado: 'Só o presidente muda.' };
  return [
    {
      titulo: 'Equipe e procedimentos',
      itens: [
        {
          id: 'responsavel',
          rotulo: 'Quem responde pela cozinha',
          ajuda: a.saiu ? 'Quem respondia não está mais na equipe da loja. Escolha outra pessoa.' : 'O nome sai no manual, nos procedimentos e na pasta do fiscal.',
          palavras: 'responsável manual boas práticas',
          tipo: 'selecao',
          opcoes: [{ v: '', rotulo: 'Ninguém escolhido' }, ...a.candidatos.map((c) => ({ v: c.id, rotulo: c.funcao ? `${c.nome}, ${c.funcao}` : c.nome }))],
          ...preso,
        },
        {
          id: 'repetir',
          rotulo: 'Refazer o curso a cada',
          ajuda: 'Conta do último curso de cada pessoa.',
          palavras: 'treino treinamento reciclagem',
          tipo: 'selecao',
          opcoes: [{ v: '6', rotulo: '6 meses' }, { v: '12', rotulo: '1 ano' }, { v: '24', rotulo: '2 anos' }],
          ...preso,
        },
        {
          id: 'cursoOnde',
          rotulo: 'O endereço do curso',
          ajuda: 'O link que a pessoa abre em Tarefas quando a loja manda o curso.',
          palavras: 'link treino',
          tipo: 'texto',
          opcional: true,
          placeholder: 'https://',
          maximo: 300,
          ...preso,
        },
        // As funções são da empresa inteira, e gravadas na hora: ficam fora da barra. O gerente não responde por elas.
        ...(a.podeMudar
          ? [
              {
                id: 'funcoesDaCozinha',
                rotulo: 'Que funções mexem com a comida',
                ajuda: 'Vale para todas as lojas. Quem está nelas aparece em Equipe e procedimentos.',
                palavras: 'cozinheiro chapeiro atendente manipulador',
                tipo: 'livre' as const,
                desenhar: () => (
                  <Button id={BOTAO_DAS_FUNCOES} type="button" variant="outline" size="sm" onClick={aoEscolherFuncoes}>
                    Escolher as funções
                  </Button>
                ),
              },
            ]
          : []),
      ],
    },
    {
      titulo: 'Recolhidos e "passei mal"',
      itens: [
        {
          id: 'lerAnvisa',
          rotulo: 'Ler a lista da Anvisa todo dia',
          ajuda: 'É pública e grátis. Desligado, a loja não fica sabendo do que foi recolhido.',
          palavras: 'recolhidos recolhimento lote',
          tipo: 'chave',
          ...preso,
        },
        {
          id: 'quemChama',
          rotulo: '"Passei mal": quem é chamado',
          ajuda: 'Se ninguém pegar em 5 minutos, chama o seguinte. O aviso chega a quem ligou o WhatsApp em Delivery › Configurações › Atendimento, no grupo "Gerente no WhatsApp".',
          palavras: 'atendimento aviso',
          tipo: 'selecao',
          opcoes: [
            { v: 'gerente', rotulo: 'O gerente, depois o presidente' },
            { v: 'presidente', rotulo: 'O presidente, depois o gerente' },
            { v: 'os_dois', rotulo: 'Os dois ao mesmo tempo' },
          ],
          ...preso,
        },
        soParaLer('roboSai', 'O robô nessa conversa', 'Sai sempre', 'Ele volta quando a pessoa fechar o caso.'),
      ],
    },
  ];
}
