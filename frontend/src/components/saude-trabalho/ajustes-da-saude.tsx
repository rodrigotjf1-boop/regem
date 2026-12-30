'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { LIMITES, ONDE_FICA, type AjustesNaTela, type ClinicaDaLoja, type ValoresDosAjustes } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { doErro } from '@/components/prazos-pessoas/use-envio';
import { Ajustes, alterados, type Ajuste, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SkeletonList } from '@/components/ui/skeleton';
import { ClinicasDasLojas } from './clinica-da-loja';

// CONFIGURAÇÕES › SAÚDE E SEGURANÇA (protótipo `mockups/regem-saude-e-seguranca.html`, "Ajustes"), só do presidente. O que não se desliga
// aparece com o cadeado e a frase, e não tem campo nem aqui nem no servidor. Só o que mudou vai à porta (V16). A clínica de cada loja se
// salva sozinha, na gaveta dela.

const ID = 'saude-ajustes';
/** O select do navegador guarda texto, e o servidor lê número. O canal em branco é o que a loja ainda não cadastrou. */
const paraTela = (v: ValoresDosAjustes): Valores => ({ ...v, guardarAnos: String(v.guardarAnos), canalDenuncia: v.canalDenuncia ?? '' });
const paraGravar = (k: string, v: Valor): Valor | null => (k === 'guardarAnos' ? Number(v) : k === 'canalDenuncia' ? String(v).trim() || null : v);
/** Em branco vale: é tirar o canal. */
const recusaDoCanal = (v: Valor): string | undefined =>
  String(v).trim() && String(v).trim().length < LIMITES.canalMenor ? 'Escreva o site, o telefone ou o e-mail do canal.' : undefined;

/** O que não se liga nem desliga aqui. `onde`: a tela em que se muda; sem ela, não se muda em lugar nenhum. */
const travado = (id: string, rotulo: string, ajuda: string, frase: string, onde: AjustesNaTela['prazoDoAcidente']['onde'] = null): Ajuste => ({
  id,
  rotulo,
  ajuda: onde ? (
    <>
      {ajuda} Muda em <LinkDoRegem onde={onde} />.
    </>
  ) : (
    ajuda
  ),
  tipo: 'livre',
  palavras: frase,
  desenhar: () => (
    <span className="inline-flex items-start gap-1.5 text-sm font-semibold">
      {!onde && <Lock className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />}
      {frase}
    </span>
  ),
});

function grupos({ clinicas, prazoDoAcidente }: AjustesNaTela, aoMudarClinica: (c: ClinicaDaLoja) => void): GrupoDeAjustes[] {
  return [
    {
      titulo: 'Exames',
      itens: [
        {
          id: 'lembrar', rotulo: 'Lembrar dos exames, treinos e equipamentos', tipo: 'chave', palavras: 'programa de riscos ações prevenção',
          ajuda: 'E do que é da loja: o programa de riscos, as ações dele, a pessoa da prevenção e quem usou uma máquina sem o treino. Pelo Mister, a você e ao gerente da loja que já ligaram o WhatsApp em Mister › Pessoas. Nasce desligado: ligue depois de preencher as datas.',
        },
        {
          id: 'avisar', rotulo: 'Avisar antes de o exame vencer', ajuda: 'É também quando a pessoa passa para "Vence logo".', tipo: 'selecao',
          opcoes: [{ v: '45_15_3', rotulo: '45, 15 e 3 dias' }, { v: '30_7', rotulo: '30 e 7 dias' }, { v: '15', rotulo: '15 dias' }],
        },
        {
          id: 'exames', rotulo: 'De quanto em quanto tempo', ajuda: 'Sem o programa de riscos, vale todo ano para a cozinha, a limpeza e a moto, e 2 anos para o caixa e o salão.', tipo: 'selecao',
          opcoes: [{ v: 'programa', rotulo: 'O que o programa de riscos disser' }, { v: 'anual', rotulo: 'Todo ano para todos' }],
        },
        {
          id: 'clinicas', rotulo: 'A clínica de cada loja', ajuda: 'Marcar o exame escreve para ela, pelo WhatsApp ou pelo e-mail de quem pede.', tipo: 'livre', largo: true, palavras: 'médico contato telefone',
          desenhar: () => <ClinicasDasLojas clinicas={clinicas} voltarPara={`${ID}-titulo`} aoMudar={aoMudarClinica} />,
        },
        travado('antes', 'Sem o exame de entrada, da volta ou de mudança', 'A norma pede o exame antes. Nos outros casos, só avisa.', 'Sempre no alto da lista'),
        {
          id: 'guardarAnos', rotulo: 'Guardar as datas de quem saiu por', ajuda: 'Depois disso, elas saem sozinhas. O prontuário é outra coisa: fica com o médico, por 20 anos.', tipo: 'selecao',
          opcoes: [{ v: '2', rotulo: '2 anos' }, { v: '5', rotulo: '5 anos' }, { v: '20', rotulo: '20 anos' }],
        },
      ],
    },
    {
      titulo: 'Treinos e máquinas',
      itens: [
        {
          id: 'maquinas', rotulo: 'Refazer o treino das máquinas', ajuda: 'Moedor, serra fita e amaciador. A norma pede antes de usar e quando a máquina muda. O prazo é escolha da loja.', tipo: 'selecao',
          opcoes: [{ v: 'anual', rotulo: 'Todo ano' }, { v: 'dois_anos', rotulo: 'A cada 2 anos' }, { v: 'quando_mudar', rotulo: 'Só quando a máquina mudar' }],
        },
        { id: 'maquinaSoTreinado', rotulo: 'Não dar a tarefa da máquina a quem não tem o treino', ajuda: 'A tarefa não some: fica sem dono, e a tela diz quem já fez o treino.', tipo: 'chave' },
        { id: 'lembrarPausa', rotulo: 'Lembrar a pausa da câmara fria na tela da cozinha', ajuda: 'Só nas lojas com câmara fria, no dia de contagem ou de carga.', tipo: 'chave' },
      ],
    },
    {
      titulo: 'Equipamento de proteção',
      itens: [
        {
          id: 'confirma', rotulo: 'Como a pessoa confirma o que recebeu e o treino que fez', ajuda: 'No papel, quem confirma é a foto do que ela assinou. O texto do extintor continua no celular.', tipo: 'selecao',
          opcoes: [{ v: 'celular', rotulo: 'No celular dela' }, { v: 'papel', rotulo: 'Assina no papel, com foto' }],
        },
      ],
    },
    {
      titulo: 'Acidente',
      itens: [
        travado('prazo', 'O prazo de comunicar', 'A loja comunica até o dia útil seguinte, mesmo que a pessoa não fique fora.', prazoDoAcidente.texto, prazoDoAcidente.onde),
        { id: 'gerenteVeAcidentes', rotulo: 'O gerente vê os acidentes da loja dele', ajuda: 'Desligado, só você vê, abre e recebe o aviso do prazo.', tipo: 'chave' },
        travado('resultado', 'Resultado de exame e motivo de afastamento', 'Vale para todos, também para o presidente.', 'Não guarda'),
      ],
    },
    {
      titulo: 'Entregador de moto',
      itens: [
        { id: 'segurarPressa', rotulo: 'Segurar texto de promoção que promete pressa', ajuda: 'Como "atrasou, é grátis". Ele mostra o trecho e você decide.', tipo: 'chave' },
        travado('placar', 'Placar ou meta de entregas por pessoa', 'A lei proíbe a disputa.', 'Não existe'),
      ],
    },
    {
      titulo: 'Assédio e medo no trabalho',
      itens: [
        {
          id: 'canalDenuncia', rotulo: 'O canal para reclamar sem dar o nome', tipo: 'texto', maximo: LIMITES.canalMaior, placeholder: 'Site, telefone ou e-mail', palavras: 'denúncia reclamação',
          ajuda: 'O que a empresa cadastrou para isso. O Regem não recebe a reclamação nem anota quem perguntou: só mostra este canal.',
        },
      ],
    },
  ];
}

function Quadro({ a, aoTrocar }: { a: AjustesNaTela; aoTrocar: (a: AjustesNaTela) => void }) {
  const salvos = paraTela(a.valores);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  // A barra sai com o botão tocado, e o foco vai ao título; quem já está em outro ajuste continua nele.
  const irPara = useLevarOFoco();
  const lista = grupos(a, (c) => aoTrocar({ ...a, clinicas: a.clinicas.map((x) => (x.loja === c.loja ? c : x)) }));
  const mudaram = alterados(lista, valores, salvos);
  const doCanal = recusaDoCanal(valores.canalDenuncia);

  const salvar = async () => {
    if (salvando || !mudaram.length || doCanal) return;
    setSalvando(true);
    setErro('');
    const enviados = valores;
    try {
      const { ajustes } = await apiSaude.gravarAjustes({ versao: a.versao, ...Object.fromEntries(mudaram.map((k) => [k, paraGravar(k, valores[k])])) });
      aoTrocar(ajustes);
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, paraTela(ajustes.valores)));
      toast.success(mudaram.length === 1 ? 'Ajuste salvo.' : 'Ajustes salvos.');
      irPara(`${ID}-titulo`, true);
    } catch (e) {
      const { ajustes: agora } = doErro<{ ajustes: AjustesNaTela }>(e);
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM' && agora) {
        // Outra pessoa salvou antes: o que esta não mexeu mostra o de agora, e o que ela mexeu continua por salvar.
        setValores((naTela) => valoresDepoisDeSalvar(salvos, naTela, paraTela(agora.valores)));
        aoTrocar(agora);
      }
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id={ID}
      titulo="Ajustes da saúde e segurança"
      grupos={lista}
      valores={valores}
      salvos={salvos}
      aoMudar={(chave, v) => setValores((agora) => ({ ...agora, [chave]: v }))}
      aoSalvar={() => void salvar()}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
        irPara(`${ID}-titulo`, true);
      }}
      salvando={salvando}
      erro={erro}
      erros={{ canalDenuncia: doCanal }}
      antes={
        <p className="text-sm">
          As datas de cada pessoa, o que a loja precisa ter e os acidentes ficam em <LinkDoRegem onde={ONDE_FICA.equipe} />.
        </p>
      }
    />
  );
}

/** Nulo: a frente está desligada, e a porta dos ajustes nem é chamada. A pergunta que falhou é falha, e não "desligada" (V37). */
const lerAjustes = async (): Promise<AjustesNaTela | null> => ((await apiSaude.disponivel()).disponivel ? apiSaude.ajustes() : null);

export function AjustesDaSaude() {
  const { l, carregar, trocar } = useLeitura<AjustesNaTela | null>(lerAjustes, 0, 'Não consegui ler os ajustes agora. Nada mudou.');
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando os ajustes…
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  if (l.tipo === 'erro')
    return (
      <Card className="p-4">
        <Falhou msg={l.msg} tentar={carregar} />
      </Card>
    );
  if (!l.v) return <EmptyState icon="🔒" title="Estes ajustes não estão abertos para você" description="A saúde e segurança ainda não está disponível na sua empresa." />;
  return <Quadro a={l.v} aoTrocar={trocar} />;
}
