'use client';

import { useState } from 'react';
import { Ajustes, alterados, type GrupoDeAjustes, type Valor, type Valores } from '@/components/ui/ajustes';
import { texto2 } from '@/components/ui/lista';
import { apiContratacao, type AjustesDaContratacao } from '@/lib/api-contratacao';
import { toast } from '@/lib/toast';
import { ListaDeAcordos } from './lista-de-acordos';
import { ListaDePisos } from './lista-de-pisos';

// PESSOAS › CONTRATAÇÃO › AJUSTES (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista", e a
// frente 1 do `docs/plano-contratacao-intermitente.md`; migs 580 e 581). No modelo de ajustes: a IA da pré-entrevista
// (as duas nascem desligadas, com o preço ao lado — CI-13), quem recebe o pedido de uma pessoa e a guarda (fixos), o piso
// de cada função e a convenção ou o acordo coletivo que a vaga CLT confere. Só o que mudou vai ao servidor (V16).

function precoAoLado(texto: string, preco: string) {
  return (
    <>
      {texto}
      <span className="mt-0.5 block font-semibold">{preco}</span>
    </>
  );
}

export function AjustesDaContratacaoTela({ dados, aoSalvo }: { dados: AjustesDaContratacao; aoSalvo: (d: AjustesDaContratacao) => void }) {
  const salvos: Valores = { resumoIa: dados.valores.resumoIa, atendenteIa: dados.valores.atendenteIa };
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  const grupos: GrupoDeAjustes[] = [
    {
      titulo: 'Pré-entrevista no WhatsApp',
      nota:
        'As mensagens da pré-entrevista dentro da janela de 24 horas entram nas 1.000 grátis por mês do número, que o delivery também gasta. Uma pré-entrevista usa de 12 a 20 delas (estimativa). Acabada a franquia, cada mensagem é cobrada.',
      itens: [
        {
          id: 'resumoIa',
          rotulo: 'Resumo da ficha pela IA',
          tipo: 'chave',
          ajuda: precoAoLado('A IA lê as respostas e escreve um resumo curto na ficha. Desligado: a ficha mostra as respostas como vieram.', 'menos de R$ 0,01 por ficha'),
          palavras: 'ia resumo ficha candidato preço',
        },
        {
          id: 'atendenteIa',
          rotulo: 'Atendente com IA na pré-entrevista',
          tipo: 'chave',
          ajuda: precoAoLado(
            'A IA entende respostas livres e dúvidas no meio das perguntas. Desligado: as perguntas fixas seguem pelos botões e listas, e a resposta livre vai para a ficha como veio.',
            'R$ 0,07 a R$ 0,12 por pré-entrevista',
          ),
          palavras: 'ia atendente whatsapp perguntas preço',
        },
        {
          id: 'quemRecebe',
          rotulo: 'Quem recebe o pedido de uma pessoa',
          tipo: 'livre',
          ajuda: 'Vai pelo Mister, fora da fila dos clientes. Fora do horário da equipe, o atendente diz quando vem a resposta (CI-27).',
          palavras: 'mister gerente pessoa humano',
          desenhar: () => <span className="text-sm font-semibold">{dados.quemRecebe}</span>,
        },
        {
          id: 'guarda',
          rotulo: 'Guarda de quem não foi contratado',
          tipo: 'livre',
          ajuda: 'A conversa, 90 dias; o registro da decisão, 2 anos; o banco de talentos, 12 meses, com renovação (CI-15).',
          palavras: 'lgpd prazo guarda apagar',
          desenhar: () => <span className={`text-sm font-semibold ${texto2}`}>fixo</span>,
        },
      ],
    },
    {
      titulo: 'Piso da função',
      nota: 'O menor salário do mês que a convenção ou o acordo coletivo garante a cada função. A vaga CLT não é publicada abaixo do piso que já vale.',
      itens: [
        {
          id: 'pisos',
          rotulo: 'Pisos cadastrados',
          tipo: 'livre',
          largo: true,
          palavras: 'piso salário função convenção',
          desenhar: () => <ListaDePisos />,
        },
      ],
    },
    {
      titulo: 'Convenção ou acordo coletivo',
      nota: 'O documento assinado da loja, em PDF. A vaga CLT 12x36 só é publicada com um que vale hoje e permite a 12x36.',
      itens: [
        {
          id: 'acordos',
          rotulo: 'Documentos enviados',
          tipo: 'livre',
          largo: true,
          palavras: 'convenção acordo coletivo 12x36 pdf sindicato',
          desenhar: () => <ListaDeAcordos />,
        },
      ],
    },
  ];

  const salvar = async () => {
    const mudou = alterados(grupos, valores, salvos);
    if (!mudou.length) return;
    const corpo: Partial<AjustesDaContratacao['valores']> = {};
    for (const k of mudou) if (k === 'resumoIa' || k === 'atendenteIa') corpo[k] = !!valores[k];
    setSalvando(true);
    setErro('');
    try {
      const d = await apiContratacao.salvarAjustes(corpo);
      setValores({ resumoIa: d.valores.resumoIa, atendenteIa: d.valores.atendenteIa });
      aoSalvo(d);
      if ('resumoIa' in corpo && d.valores.resumoIa) {
        toast.success('Salvo. O resumo pela IA vale para as próximas fichas desta loja. O gasto aparece no uso de IA da empresa.');
      } else {
        toast.success('Salvo.');
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'tente de novo.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Ajustes
      id="contratacao-ajustes"
      titulo="Ajustes"
      grupos={grupos}
      valores={valores}
      salvos={salvos}
      aoMudar={(k: string, v: Valor) => setValores((x) => ({ ...x, [k]: v }))}
      aoSalvar={salvar}
      aoDescartar={() => {
        setValores(salvos);
        setErro('');
      }}
      salvando={salvando}
      erro={erro}
      antes={<p className={`text-sm ${texto2}`}>Loja: {dados.loja.nome}</p>}
    />
  );
}
