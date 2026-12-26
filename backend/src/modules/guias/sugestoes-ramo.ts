// Biblioteca de POPs sugeridos por ramo (didáticos, base Anvisa RDC 216 p/ food
// service). São RASCUNHOS editáveis — o gestor ajusta antes de publicar.
export type SugestaoPop = {
  titulo: string;
  descricao: string; // objetivo
  alcance?: string;
  responsavelExecuta?: string;
  responsavelSupervisiona?: string;
  materiais?: string;
  frequencia: string;
  passos: string[];
};

export const SUGESTOES_POP: Record<string, SugestaoPop[]> = {
  food_service: [
    {
      titulo: 'Higienização de bancadas e utensílios',
      descricao: 'Garantir a higienização correta de bancadas e utensílios ao final de cada uso/turno, evitando contaminação cruzada.',
      alcance: 'Cozinha e áreas de manipulação.',
      responsavelExecuta: 'Auxiliar de cozinha / cozinheiro',
      responsavelSupervisiona: 'Chefe de cozinha',
      materiais: 'Detergente neutro, água potável, sanitizante (hipoclorito 200 ppm), panos limpos, EPIs (luvas).',
      frequencia: 'turno',
      passos: [
        'Retirar resíduos e restos de alimentos das superfícies.',
        'Lavar com água e detergente neutro, esfregando toda a superfície.',
        'Enxaguar com água potável até remover o detergente.',
        'Aplicar solução sanitizante (hipoclorito 200 ppm) e aguardar o tempo de contato.',
        'Deixar secar naturalmente ou com pano limpo exclusivo.',
        'Registrar a higienização na planilha do turno.',
      ],
    },
    {
      titulo: 'Recebimento de mercadorias',
      descricao: 'Padronizar a conferência e o armazenamento de mercadorias no recebimento, garantindo qualidade e rastreabilidade.',
      alcance: 'Área de recebimento e estoque.',
      responsavelExecuta: 'Estoquista',
      responsavelSupervisiona: 'Gerente',
      materiais: 'Termômetro, balança, prancheta/nota, EPIs.',
      frequencia: 'sob_demanda',
      passos: [
        'Conferir nota fiscal x pedido (itens, quantidades, preços).',
        // Os -12 °C são o da CHEGADA; guardado, o congelado fica a -18 °C ou menos (Anvisa, RDC 216/2004, item 4.8.16).
        'Verificar a temperatura na chegada: refrigerados ≤ 5 °C e congelados ≤ -12 °C.',
        'Guardar logo o que é do frio: na loja, o congelado fica a -18 °C ou menos.',
        'Checar validade, integridade da embalagem e ausência de pragas.',
        'Pesar/contar e registrar divergências.',
        'Armazenar seguindo FEFO (o que vence primeiro sai primeiro).',
        'Lançar a entrada no estoque do sistema.',
      ],
    },
    {
      titulo: 'Higiene e saúde do manipulador',
      descricao: 'Assegurar a higiene pessoal e a saúde dos manipuladores de alimentos.',
      alcance: 'Todos os colaboradores que manipulam alimentos.',
      responsavelExecuta: 'Colaborador',
      responsavelSupervisiona: 'Supervisor de turno',
      materiais: 'Uniforme limpo, touca, sabonete antisséptico, álcool 70%, EPIs.',
      frequencia: 'diaria',
      passos: [
        'Vestir uniforme limpo, touca e calçado fechado.',
        'Higienizar as mãos ao iniciar, ao trocar de tarefa e após o banheiro.',
        'Manter unhas curtas, sem esmalte, sem adornos.',
        'Comunicar ao gestor qualquer sintoma de doença ou ferimento.',
        'Repetir a higienização das mãos ao longo do turno.',
      ],
    },
    {
      titulo: 'Controle de validade e FEFO',
      descricao: 'Controlar validades e a rotatividade do estoque para reduzir perdas.',
      alcance: 'Estoque, câmaras e geladeiras.',
      responsavelExecuta: 'Estoquista / cozinheiro',
      responsavelSupervisiona: 'Gerente',
      materiais: 'Etiquetas de validade, caneta, sistema de estoque.',
      frequencia: 'diaria',
      passos: [
        'Etiquetar todo produto aberto/manipulado com data e validade.',
        'Posicionar o que vence antes à frente (FEFO).',
        'Conferir diariamente itens próximos do vencimento.',
        'Separar e registrar descarte do que venceu.',
        'Repor conforme o ponto de pedido.',
      ],
    },
    // Os dois POPs que faltavam dos quatro que a Anvisa exige de todo serviço de alimentação (RDC 216/2004, 4.11.4):
    // o controle de pragas (4.3) e a higienização do reservatório de água (4.5.3, no máximo a cada 6 meses).
    {
      titulo: 'Controle integrado de vetores e pragas urbanas',
      descricao: 'Impedir a atração, o abrigo, o acesso e a proliferação de insetos e roedores, e registrar o controle feito.',
      alcance: 'Toda a loja: cozinha, estoque, salão, áreas externas e de lixo.',
      responsavelExecuta: 'Responsável de turno',
      responsavelSupervisiona: 'Gerente',
      materiais: 'Telas milimétricas, ralos com fecho, lixeiras com tampa e pedal, lanterna, planilha de inspeção.',
      frequencia: 'semanal',
      passos: [
        'Conferir telas, ralos, vedação de portas e frestas; pedir o conserto do que estiver aberto.',
        'Manter o lixo em lixeiras tampadas e retirá-lo da área de preparo sempre que encher e ao fim do turno.',
        'Procurar sinais de pragas (fezes, roeduras, insetos vivos ou mortos) no estoque, atrás de equipamentos e nos ralos.',
        'Achou sinal: registrar onde e quando, avisar o gerente e reforçar a limpeza do local.',
        'Controle químico só por empresa especializada; guardar o comprovante do serviço com os produtos usados.',
        'Depois da aplicação, higienizar equipamentos e utensílios antes de voltar a usar.',
      ],
    },
    {
      titulo: 'Higienização do reservatório de água',
      descricao: 'Manter a caixa-d’água limpa e a água potável, com a higienização no máximo a cada 6 meses e o registro guardado.',
      alcance: 'Reservatórios de água da loja (caixa-d’água e cisterna).',
      responsavelExecuta: 'Empresa especializada ou colaborador treinado',
      responsavelSupervisiona: 'Gerente',
      materiais: 'EPIs (luvas, botas), escova de cerdas macias, panos limpos, solução clorada própria para água, planilha de registro.',
      frequencia: 'sob_demanda',
      passos: [
        'Agendar a higienização com folga para que nunca passe de 6 meses desde a última.',
        'Fechar a entrada de água e esvaziar o reservatório, guardando um pouco para a limpeza.',
        'Esfregar paredes e fundo com escova e pano limpos, sem sabão nem produto abrasivo; retirar a sujeira.',
        'Desinfetar com a solução clorada indicada pelo fabricante, respeitar o tempo de contato e enxaguar.',
        'Conferir a tampa bem fechada e sem rachaduras, e encher de novo.',
        'Registrar a data, quem fez e o produto usado; guardar o certificado quando for empresa contratada.',
      ],
    },
  ],
  geral: [
    {
      titulo: 'Abertura da loja',
      descricao: 'Padronizar as tarefas de abertura para iniciar o dia com tudo pronto.',
      responsavelExecuta: 'Responsável de turno',
      responsavelSupervisiona: 'Gerente',
      frequencia: 'diaria',
      passos: [
        'Conferir limpeza e organização do salão/área de atendimento.',
        'Ligar equipamentos e checar funcionamento.',
        'Abrir o caixa com o fundo de troco.',
        'Conferir estoque de itens do dia.',
        'Registrar a abertura.',
      ],
    },
    {
      titulo: 'Fechamento da loja',
      descricao: 'Padronizar o fechamento, garantindo caixa conferido e ambiente seguro.',
      responsavelExecuta: 'Responsável de turno',
      responsavelSupervisiona: 'Gerente',
      frequencia: 'diaria',
      passos: [
        'Fechar o caixa (conferência cega) e registrar a diferença.',
        'Limpar e organizar as áreas.',
        'Desligar equipamentos não essenciais.',
        'Conferir portas, luzes e alarme.',
        'Registrar o fechamento.',
      ],
    },
  ],
};
