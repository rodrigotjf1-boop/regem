'use client';

import Link from 'next/link';
import { RegemMark } from '@/components/brand/regem-mark';

// Identificação do controlador. A RAZÃO SOCIAL é o que vale num documento legal —
// "DMS Tecnologias" é o nome fantasia (e o nome do portfólio no Meta Business).
const RAZAO_SOCIAL = 'SISTER TECNOLOGIA LTDA';
const NOME_FANTASIA = 'DMS Tecnologias';
const ENDERECO = 'R. Visconde de Pirajá, 414, sala 718 — Rio de Janeiro/RJ, CEP 22.410-905';
// Conferido na Receita (BrasilAPI) em 26/08/2026: bate com a razão social e o
// endereço acima; situação cadastral ATIVA. Se ficar vazio, a linha do CNPJ
// simplesmente não renderiza — melhor omitir do que publicar número errado.
const CNPJ = '67.748.508/0001-43';
// Data da última revisão do texto. Atualize ao mexer no conteúdo.
const ATUALIZADO_EM = '2 de janeiro de 2027';
const CONTATO = 'suporte@dmsregem.com';

// Política de Privacidade pública (LGPD). Mesmo padrão visual das outras páginas
// públicas (ver /como-funciona): CSS escopado, tema navy + âmbar da marca.
const CSS = `
.pv{font-family:var(--font-sans);background:#0D1A2B;color:#F2F5F9;min-height:100dvh}
.pv a{color:inherit;text-decoration:none}
.pv .wrap{max-width:820px;margin:0 auto;padding:0 24px}
.pv header{display:flex;align-items:center;gap:12px;padding:20px 24px;border-bottom:1px solid #1A3050}
.pv header .logo{display:flex;align-items:center;gap:10px;font-family:var(--font-display);font-weight:800;font-size:19px}
.pv header nav{margin-left:auto;display:flex;gap:22px;font-size:14.5px;color:#9FB2C8;align-items:center;flex-wrap:wrap}
.pv header nav a:hover{color:#F2F5F9}
.pv .btn{background:#E8A845;color:#2A1D06;padding:10px 20px;border-radius:999px;font-weight:700;font-size:14.5px}
.pv .hero{text-align:center;padding:56px 24px 8px}
.pv .eyebrow{font-family:var(--font-mono);font-size:12px;letter-spacing:.3em;color:#E8A845;text-transform:uppercase}
.pv h1{font-family:var(--font-display);font-weight:800;font-size:clamp(30px,5vw,44px);letter-spacing:-.02em;margin:14px 0 12px}
.pv .lead{color:#9FB2C8;font-size:16.5px;max-width:600px;margin:0 auto;line-height:1.55}
.pv .selo{font-family:var(--font-mono);font-size:12.5px;color:#7C8CA3;margin-top:18px}
.pv .sumario{background:#12233A;border:1px solid #1A3050;border-radius:16px;padding:20px 24px;margin:36px 0 8px}
.pv .sumario h2{font-family:var(--font-display);font-size:15px;font-weight:700;color:#E8A845;margin:0 0 12px;text-transform:uppercase;letter-spacing:.06em}
.pv .sumario ol{margin:0;padding-left:20px;display:grid;grid-template-columns:1fr 1fr;gap:7px 24px;color:#C4D0DE;font-size:14.5px}
.pv .sumario a:hover{color:#E8A845;text-decoration:underline}
.pv section{margin:40px 0}
.pv section h2{font-family:var(--font-display);font-size:22px;font-weight:700;margin:0 0 14px;scroll-margin-top:24px}
.pv section h2 .n{font-family:var(--font-mono);font-size:15px;color:#E8A845;margin-right:10px}
.pv h3{font-family:var(--font-display);font-size:16px;font-weight:700;color:#E8A845;margin:22px 0 8px}
.pv p{color:#C4D0DE;font-size:15.5px;line-height:1.68;margin:0 0 14px}
.pv ul,.pv section ol{margin:0 0 14px;padding-left:20px;display:flex;flex-direction:column;gap:8px;color:#C4D0DE;font-size:15.5px;line-height:1.6}
.pv strong{color:#F2F5F9;font-weight:700}
.pv .tabela{overflow-x:auto;margin:0 0 16px;border:1px solid #1A3050;border-radius:12px}
.pv table{width:100%;border-collapse:collapse;font-size:14.5px;min-width:520px}
.pv caption{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.pv th,.pv td{text-align:left;padding:11px 16px;border-bottom:1px solid #1A3050;vertical-align:top;color:#C4D0DE}
.pv th{background:#12233A;color:#F2F5F9;font-weight:700;font-size:13.5px;text-transform:uppercase;letter-spacing:.04em}
.pv tr:last-child td{border-bottom:none}
.pv .nota{background:rgba(232,168,69,.08);border:1px solid rgba(232,168,69,.25);border-radius:12px;padding:14px 18px;color:#E7C79A;font-size:14.5px;line-height:1.6;margin:0 0 16px}
.pv .contato{background:#12233A;border:1px solid #1A3050;border-radius:16px;padding:22px 24px;margin:8px 0 56px}
.pv .contato p{margin-bottom:8px}
.pv .contato a{color:#E8A845;font-weight:700}
.pv footer{border-top:1px solid #1A3050;padding:24px;text-align:center;color:#7C8CA3;font-size:13px}
@media(max-width:640px){
  .pv .sumario ol{grid-template-columns:1fr}
  .pv table{min-width:0}
  .pv table,.pv tbody,.pv tr,.pv td{display:block}
  .pv thead{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
  .pv tr{padding:10px 0;border-bottom:1px solid #1A3050}
  .pv tbody tr:last-child{border-bottom:none}
  .pv td{padding:3px 16px;border-bottom:none}
  .pv td:first-child{color:#F2F5F9;font-weight:700}
}
`;

type Secao = { id: string; t: string; corpo: React.ReactNode };

const SECOES: Secao[] = [
  {
    id: 'quem-somos',
    t: 'Quem somos e a quem esta política se aplica',
    corpo: (
      <>
        <p>
          O <strong>Regem</strong> é uma plataforma de gestão operacional para empresas,
          desenvolvida e operada por <strong>{RAZAO_SOCIAL}</strong>, que atua sob o nome{' '}
          <strong>{NOME_FANTASIA}</strong>
          {CNPJ ? <> — CNPJ {CNPJ}</> : null}, com sede em {ENDERECO}. Esta política explica quais
          dados pessoais são tratados no Regem, com qual finalidade, por quanto tempo e quais são
          os seus direitos, nos termos da <strong>Lei nº 13.709/2018 (LGPD)</strong>.
        </p>
        <p>Ela se aplica a três grupos de pessoas:</p>
        <ul>
          <li>
            <strong>Empresas assinantes</strong> e as pessoas que administram a conta (sócios,
            gestores).
          </li>
          <li>
            <strong>Colaboradores</strong> das empresas assinantes, que usam o sistema para
            escala, tarefas, ponto e operação.
          </li>
          <li>
            <strong>Clientes finais</strong> dessas empresas, quando fazem pedidos pelo cardápio
            digital, delivery ou canais de atendimento.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'papeis',
    t: 'Nosso papel: operador, não dono dos seus dados',
    corpo: (
      <>
        <p>
          Essa distinção é a mais importante deste documento, porque define quem decide o que
          acontece com cada dado.
        </p>
        <ul>
          <li>
            Sobre os dados que a <strong>empresa assinante cadastra no sistema</strong> — seus
            colaboradores, seus clientes, seus pedidos — a empresa é a{' '}
            <strong>controladora</strong> e a {NOME_FANTASIA} atua como{' '}
            <strong>operadora</strong>: tratamos esses dados apenas seguindo as instruções da
            empresa e para fazer o serviço funcionar. Não vendemos, não alugamos e não usamos
            esses dados para publicidade.
          </li>
          <li>
            Sobre os dados da <strong>própria relação de assinatura</strong> — cadastro da
            empresa, dados de cobrança, registros de acesso e suporte — a {NOME_FANTASIA} é a{' '}
            <strong>controladora</strong>.
          </li>
        </ul>
        <p>
          Na prática: se você é colaborador ou cliente de uma loja que usa o Regem e quer excluir
          ou corrigir um dado, o pedido deve ser dirigido primeiro à empresa com quem você se
          relaciona. Também atendemos você diretamente e, quando necessário, acionamos a empresa
          responsável.
        </p>
      </>
    ),
  },
  {
    id: 'dados',
    t: 'Quais dados tratamos',
    corpo: (
      <>
        <div className="tabela">
          <table>
            <caption>Categorias de dados pessoais tratados pelo Regem</caption>
            <thead>
              <tr>
                <th>Categoria</th>
                <th>Dados</th>
                <th>De onde vem</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Conta e acesso</td>
                <td>
                  Nome, e-mail, telefone, senha (armazenada com hash), PIN de operação, perfil de
                  acesso, registros de login e a identificação de cada aparelho pareado (o código que
                  o Regem gera ao parear o celular do app, o terminal de ponto ou o KDS, com o nome e
                  o sistema do aparelho)
                </td>
                <td>Cadastro feito pela empresa</td>
              </tr>
              <tr>
                <td>Empresa assinante</td>
                <td>Razão social, CNPJ, endereço, dados de cobrança da assinatura</td>
                <td>Cadastro e consultas públicas de CNPJ</td>
              </tr>
              <tr>
                <td>Colaborador</td>
                <td>
                  Nome, função, setor, escala de trabalho, tarefas executadas, documentos com
                  ciência registrada
                </td>
                <td>Cadastro pela empresa</td>
              </tr>
              <tr>
                <td>Ponto eletrônico</td>
                <td>
                  Marcações de entrada e saída, NSR sequencial, comprovantes e arquivos AFD/AEJ;
                  foto do momento da marcação, quando a empresa ativa esse recurso
                </td>
                <td>Terminal de ponto / app do colaborador</td>
              </tr>
              <tr>
                <td>Contratação, quando a empresa usa esse recurso</td>
                <td>
                  Os dados e os documentos da admissão, a chave Pix, o resultado do exame de saúde
                  ocupacional (apto ou inapto), o contrato, as convocações e a conta de cada turno
                </td>
                <td>Link de admissão enviado à pessoa e registro feito pela empresa</td>
              </tr>
              <tr>
                <td>Cadastro do entregador</td>
                <td>
                  Com que ele entrega, os documentos do motofrete (CNH, curso, inspeção da moto) com a
                  validade e os dias com entrega. Quando a empresa usa o recurso de contratação, também a
                  distância de cada saída do entregador empregado que usa moto, calculada pelos endereços
                  das entregas. Do entregador MEI, também o CNPJ, as notas de serviço, os pedidos
                  oferecidos com a resposta dele e o nome de quem ele indicar para substituí-lo
                </td>
                <td>Cadastro pela empresa / app do entregador</td>
              </tr>
              <tr>
                <td>Cliente final</td>
                <td>
                  Nome, telefone, endereço de entrega, histórico de pedidos, saldo de cashback e
                  fidelidade
                </td>
                <td>Informado pelo próprio cliente ao pedir</td>
              </tr>
              <tr>
                <td>Perfil de consumo</td>
                <td>
                  Hábitos calculados a partir dos pedidos diretos, o que o cliente vê e procura no
                  cardápio e o que ele decide contar à loja
                </td>
                <td>Calculado pelo sistema ou informado pelo próprio cliente</td>
              </tr>
              <tr>
                <td>Origem do pedido</td>
                <td>
                  De onde a pessoa chegou ao cardápio (campanha, anúncio e código do clique), quando
                  a loja mede os próprios anúncios
                </td>
                <td>Link do anúncio ou da campanha que a pessoa abriu</td>
              </tr>
              <tr>
                <td>Atendimento</td>
                <td>
                  Mensagens trocadas nos canais de atendimento (texto, foto e áudio), incluindo o
                  WhatsApp, o Direct do Instagram, o Messenger do Facebook e o chat dos pedidos do
                  iFood e da 99 (no Instagram, também o nome e o @ do perfil de quem escreveu; no
                  Messenger, o nome do perfil)
                </td>
                <td>Conversa iniciada pelo cliente</td>
              </tr>
              <tr>
                <td>Entrega</td>
                <td>
                  Identificação do entregador e a localização do celular dele (GPS), de duas formas.{' '}
                  <strong>Durante as entregas:</strong> enquanto há entrega em andamento, o app envia a
                  posição a cada 10 segundos, mais ou menos, inclusive com a tela apagada ou o app em
                  segundo plano, e o celular mostra que a localização está em uso: no Android, o aviso
                  “Entrega em andamento” na barra; no iPhone, o indicador azul no alto da tela. A loja acompanha
                  a posição no mapa. O cliente vê no link de acompanhamento do pedido onde o entregador
                  está quando o pedido já saiu e é a próxima entrega dele (sem ver as outras entregas) e
                  pode ser avisado quando ele está chegando. Nos pedidos da 99 que a loja entrega, a 99
                  recebe a posição para o cliente acompanhar no app dela.{' '}
                  <strong>Uma vez, no toque, com o app aberto:</strong> ao entrar na fila de entregas da
                  loja (para conferir que ele está na loja), ao abrir a rota de um pedido (para traçar o
                  caminho), ao tocar em “Não acho o endereço: mandar minha posição” (o cliente recebe a
                  posição pelo WhatsApp da loja ou, se o entregador escolher, pelo WhatsApp dele, sem
                  passar pelo Regem) e ao concluir uma entrega sem código (para conferir que foi no
                  endereço). O nome e o telefone do entregador só vão ao cliente se ele ligar
                  “Compartilhar meu contato no aviso” no app. Fora desses momentos, o app não lê nem envia
                  a localização
                </td>
                <td>App do entregador</td>
              </tr>
              <tr>
                <td>Aplicativo Mister</td>
                <td>
                  De quem administra a empresa e usa o app: o número do celular, o código de entrada, o
                  nome e o sistema do aparelho, a versão do app, uma chave que o próprio aparelho cria
                  para provar que é ele, o que a pessoa escreve ao Mister e as respostas. A digital e o
                  rosto nunca saem do celular: o app só recebe dele a resposta de que reconheceu a
                  pessoa. O app não lê a localização, os contatos nem as fotos
                </td>
                <td>Informado pela pessoa ou gerado quando ela entra no app e o usa</td>
              </tr>
              <tr>
                <td>Operação</td>
                <td>Fotos de vistoria, desperdício e conferência de estoque</td>
                <td>Registro feito pelo colaborador</td>
              </tr>
              <tr>
                <td>Registros técnicos</td>
                <td>
                  Endereço IP, data e hora, ações realizadas no sistema (trilha de auditoria),
                  erros e diagnósticos
                </td>
                <td>Gerado automaticamente pelo uso</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          O Regem <strong>não trata dados de crianças e adolescentes</strong> de forma
          intencional, e não solicita dados sensíveis (origem racial, convicção religiosa, opinião
          política, saúde, vida sexual, dado genético ou biométrico) para nenhuma funcionalidade.
        </p>
        <p>
          A <strong>pesquisa de clima organizacional é anônima</strong>: as respostas não são
          vinculadas ao colaborador, e a direção da empresa só enxerga o resultado consolidado.
        </p>
      </>
    ),
  },
  {
    id: 'finalidades',
    t: 'Para que usamos e com qual base legal',
    corpo: (
      <>
        <div className="tabela">
          <table>
            <caption>Finalidades de tratamento e respectivas bases legais</caption>
            <thead>
              <tr>
                <th>Finalidade</th>
                <th>Base legal (LGPD)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>
                  Criar e manter a conta, autenticar o acesso e aplicar as permissões de cada
                  perfil
                </td>
                <td>Execução de contrato (art. 7º, V)</td>
              </tr>
              <tr>
                <td>
                  Operar as funcionalidades contratadas: escala, tarefas, estoque, pedidos,
                  entrega, financeiro
                </td>
                <td>Execução de contrato (art. 7º, V)</td>
              </tr>
              <tr>
                <td>
                  Registrar jornada de trabalho e emitir comprovantes e arquivos fiscais de ponto
                </td>
                <td>
                  Cumprimento de obrigação legal (art. 7º, II) — Portaria MTP nº 671/2021
                </td>
              </tr>
              <tr>
                <td>Emitir documentos fiscais e guardar registros contábeis</td>
                <td>Cumprimento de obrigação legal (art. 7º, II)</td>
              </tr>
              <tr>
                <td>Registrar foto no momento da marcação de ponto</td>
                <td>Consentimento específico do colaborador (art. 7º, I)</td>
              </tr>
              <tr>
                <td>Manter trilha de auditoria de quem fez o quê, quando e de onde</td>
                <td>Legítimo interesse — segurança e prevenção a fraude (art. 7º, IX)</td>
              </tr>
              <tr>
                <td>Enviar avisos operacionais sobre um pedido em andamento</td>
                <td>Execução de contrato / legítimo interesse (art. 7º, V e IX)</td>
              </tr>
              <tr>
                <td>
                  Registrar de onde o cliente chegou ao cardápio, para a loja medir os próprios
                  anúncios
                </td>
                <td>
                  Legítimo interesse da empresa (art. 7º, IX); o cliente pode recusar no checkout
                </td>
              </tr>
              <tr>
                <td>
                  Enviar promoções da própria empresa (campanhas, cupons) a quem já é cliente dela
                </td>
                <td>
                  Legítimo interesse da empresa (art. 7º, IX, e art. 10, I), com aviso no pedido e
                  saída a qualquer momento; ou consentimento do destinatário (art. 7º, I), quando
                  ele liga a opção
                </td>
              </tr>
              <tr>
                <td>
                  Montar o perfil de consumo de quem pede direto na loja, quando a empresa liga o
                  recurso, para sugerir produtos, atender melhor e escolher quem recebe cada
                  promoção e quando
                </td>
                <td>
                  Legítimo interesse da empresa (art. 7º, IX, e art. 10), com direito de oposição a
                  qualquer momento
                </td>
              </tr>
              <tr>
                <td>
                  Guardar o que você decide contar à loja, como o nome pelo qual prefere ser chamado,
                  seu time e suas preferências e, se você pedir, uma alergia
                </td>
                <td>
                  Consentimento (art. 7º, I); para a alergia, consentimento específico e destacado
                  (art. 11, I)
                </td>
              </tr>
              <tr>
                <td>Prestar suporte técnico e investigar incidentes</td>
                <td>Legítimo interesse (art. 7º, IX)</td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3>Promoções pelo WhatsApp</h3>
        <p>
          Quem compra pelo cardápio online pode receber promoções da própria loja pelo WhatsApp. No
          primeiro pedido, a opção aparece marcada e você pode desmarcá-la antes de enviar. A loja
          faz esse envio com base no legítimo interesse de divulgar os seus produtos a quem já é
          cliente dela. Guardamos o número, a data e a hora, por onde a escolha foi feita e a frase
          que foi mostrada.
        </p>
        <p>
          Você pode sair quando quiser, e a saída vale na hora: responda SAIR a qualquer mensagem
          ou desligue a opção no seu Perfil no cardápio. A empresa pode usar uma ferramenta de
          campanhas contratada por ela para enviar essas mensagens; nesse caso a ferramenta recebe
          o seu contato e a sua escolha, e trabalha para a empresa.
        </p>
        <h3>Perfil de consumo</h3>
        <p>
          Quando a loja liga este recurso, o sistema monta um perfil de quem pede direto nela, como
          pelo cardápio online, pelo WhatsApp ou no balcão. Pedidos feitos pelo iFood e pela 99 não
          entram.
        </p>
        <ul>
          <li>
            <strong>O que entra:</strong> o que você costuma pedir, os dias e horários habituais, a
            frequência, quanto gasta, a forma de pagamento, as reclamações agrupadas por motivo, as
            avaliações dos pedidos e se você costuma pedir em feriados, datas comemorativas, no
            começo do mês ou em eventos da loja. Com as recomendações ligadas, entra também o que
            você abre, adiciona e procura no cardápio.
          </li>
          <li>
            <strong>Para que serve:</strong> sugerir produtos, ajudar a equipe e o robô a atender
            você melhor e escolher quem recebe cada promoção da própria loja e em que momento.
          </li>
          <li>
            <strong>Como você fica sabendo:</strong> o aviso aparece antes de você enviar o pedido pelo
            cardápio, no resumo do pedido feito pelo WhatsApp e quando você entra na sua conta.
            Guardamos o texto mostrado, a data e a hora.
          </li>
          <li>
            <strong>O que o robô recebe:</strong> quando a loja usa o robô de atendimento, ele recebe
            um resumo com o que você costuma pedir e quando, como prefere ser atendido e cuidados
            como uma alergia que você pediu para guardar ou uma reclamação repetida.
          </li>
          <li>
            <strong>Como recusar:</strong> no cardápio da loja, abra Sua conta › Perfil › Privacidade
            e marque &quot;Não quero ser analisado&quot;, ou mande PRIVACIDADE no WhatsApp da loja
            para receber o link. O perfil calculado é apagado na hora e não é refeito, e o robô e a
            equipe passam a usar só o pedido em curso. No mesmo lugar você pode desligar apenas as
            recomendações, e o que você viu no cardápio volta a ser anônimo.
          </li>
        </ul>
        <p>
          <strong>Não usamos seus dados para treinar modelos de inteligência artificial</strong> nem
          os disponibilizamos para esse fim por terceiros.
        </p>
      </>
    ),
  },
  {
    id: 'fotos',
    t: 'Fotos, consentimento e expurgo',
    corpo: (
      <>
        <p>
          Fotos são o dado mais sensível que o Regem manipula, e por isso têm regra própria. Toda
          foto registrada no ponto, em vistoria ou em lançamento de desperdício é gravada com{' '}
          <strong>marcação de consentimento</strong> e <strong>data de expurgo</strong>: passado o
          prazo definido pela empresa, o arquivo é eliminado automaticamente.
        </p>
        <ul>
          <li>
            A captura de foto no ponto é <strong>opcional</strong> — a empresa liga ou desliga o
            recurso, e a marcação de ponto funciona sem ela.
          </li>
          <li>
            O colaborador pode <strong>revogar o consentimento</strong> a qualquer momento; a
            partir daí, novas fotos deixam de ser capturadas e as anteriores são eliminadas,
            ressalvado o que a empresa precise manter por obrigação legal.
          </li>
          <li>
            A foto <strong>não é usada como biometria</strong>: não há reconhecimento facial nem
            comparação automática de rostos. Ela serve apenas como comprovante visual da marcação.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'compartilhamento',
    t: 'Com quem compartilhamos',
    corpo: (
      <>
        <p>
          Não vendemos dados pessoais. Compartilhamos apenas o necessário para o serviço funcionar,
          com fornecedores que atuam como operadores e estão obrigados contratualmente a proteger
          essas informações:
        </p>
        <div className="tabela">
          <table>
            <caption>Fornecedores que podem tratar dados a nosso pedido</caption>
            <thead>
              <tr>
                <th>Fornecedor</th>
                <th>Para quê</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Provedores de nuvem e banco de dados</td>
                <td>Hospedagem da aplicação, do banco e dos arquivos enviados</td>
              </tr>
              <tr>
                <td>Cloudflare</td>
                <td>Proteção contra ataques e entrega do site</td>
              </tr>
              <tr>
                <td>Meta Platforms (WhatsApp Business, Instagram e Messenger)</td>
                <td>
                  Envio e recebimento das mensagens de atendimento por WhatsApp, pelo Direct do
                  Instagram e pelo Messenger do Facebook
                </td>
              </tr>
              <tr>
                <td>Provedores de pagamento</td>
                <td>
                  Cobrança da assinatura e processamento de pagamentos de pedidos (PIX, cartão)
                </td>
              </tr>
              <tr>
                <td>Plataformas de delivery integradas</td>
                <td>
                  Receber e atualizar pedidos originados nesses canais, trocar as mensagens do chat do
                  pedido com o cliente e, nos pedidos da 99 que a loja entrega, enviar à 99 a posição do
                  entregador durante a entrega, para o cliente acompanhar no app dela
                </td>
              </tr>
              <tr>
                <td>Provedor de modelo de linguagem</td>
                <td>
                  Gerar as respostas do robô de atendimento, quando a empresa ativa o recurso,
                  incluindo o resumo do perfil de consumo descrito acima
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <h3>Integrações autorizadas pela empresa</h3>
        <p>
          Quando a empresa assinante autoriza, uma ferramenta contratada por ela, como a de
          marketing, lê pela nossa API de integração os pedidos, os cupons e a origem dos pedidos da
          loja autorizada. Cada autorização vale só para aquela loja e aqueles dados, e a empresa
          pode cancelá-la quando quiser. Nessa leitura, a ferramenta trabalha para a empresa. Se a
          empresa autorizar, a ferramenta também pode ver o tamanho dos públicos do perfil de
          consumo, só em números, sem identificar nenhum cliente.
        </p>
        <p>
          Se a empresa autorizar, a ferramenta de marketing também pode enviar ao Regem um resumo do
          marketing da loja: os números do plano de conteúdo, das postagens e das campanhas, as
          sugestões e os avisos. O resumo leva só números somados e os links das telas da própria
          ferramenta: o formato dele não tem lugar para nome ou telefone de cliente, texto de
          comentário ou de mensagem direta, senha ou chave de acesso, e o Regem recusa o envio que
          traga um campo fora desse formato. O Regem guarda o resumo para o administrador virtual da
          empresa (o Mister) responder sobre o marketing.
        </p>
        <p>
          Também podemos compartilhar dados para <strong>cumprir ordem judicial</strong> ou
          requisição de autoridade competente, e para exercer ou defender direitos em processo.
        </p>
        <h3>Transferência internacional</h3>
        <p>
          Parte desses fornecedores mantém servidores fora do Brasil. Nesses casos, a transferência
          ocorre com as garantias exigidas pelo art. 33 da LGPD, por meio de cláusulas contratuais
          de proteção firmadas com cada fornecedor.
        </p>
      </>
    ),
  },
  {
    id: 'retencao',
    t: 'Por quanto tempo guardamos',
    corpo: (
      <>
        <ul>
          <li>
            <strong>Enquanto a conta estiver ativa:</strong> os dados operacionais ficam
            disponíveis para a empresa usar o sistema.
          </li>
          <li>
            <strong>Registros de ponto e documentos fiscais:</strong> pelo prazo exigido pela
            legislação trabalhista e fiscal, ainda que a conta seja encerrada.
          </li>
          <li>
            <strong>Localização do entregador:</strong> guardamos só a última posição enviada durante
            as entregas, trocada a cada novo envio do app — não há histórico do caminho. O cliente
            só vê a posição enquanto ela tem até 10 minutos. A posição lida no toque em “Concluir
            entrega”, na entrada na fila e ao abrir a rota serve só para conferir a distância ou
            traçar o caminho e não é guardada; a que o entregador manda pelo “mandar minha posição”
            vai ao cliente numa mensagem do WhatsApp (o da loja ou o dele).
          </li>
          <li>
            <strong>Aplicativo Mister:</strong> o número digitado na entrada e o código, por até 3 dias;
            o aparelho, enquanto estiver ligado e por mais 180 dias depois de desligado, como prova de
            quem tinha acesso; o que foi escrito ao Mister, por até 90 dias.
          </li>
          <li>
            <strong>Fotos:</strong> até a data de expurgo definida pela empresa, quando são
            eliminadas automaticamente.
          </li>
          <li>
            <strong>Origem do pedido no cardápio:</strong> o código do clique é apagado em até 90
            dias; a campanha e o anúncio ficam com o pedido.
          </li>
          <li>
            <strong>Perfil de consumo:</strong> enquanto você continuar pedindo. Depois de 12 meses
            sem pedido direto na loja, ele é apagado automaticamente. Se você voltar a pedir, o
            perfil é calculado de novo a partir do histórico de pedidos.
          </li>
          <li>
            <strong>O que você contou à loja, inclusive uma alergia:</strong> é apagado
            automaticamente quando se passam 12 meses sem pedido direto e sem você atualizar a
            informação. Se voltar depois disso, avise a loja de novo sobre a alergia.
          </li>
          <li>
            <strong>O que você vê e procura no cardápio:</strong> fica ligado a você por até 90 dias.
          </li>
          <li>
            <strong>Resumo do marketing enviado pela ferramenta autorizada:</strong> até 13 meses. Se
            a empresa tirar a autorização ou a ligação com a ferramenta acabar, os resumos daquela
            loja são apagados em até 30 dias.
          </li>
          <li>
            <strong>Suas escolhas de privacidade:</strong> guardamos o que foi escolhido e quando,
            enquanto o cadastro existir, como prova de que a sua decisão foi respeitada.
          </li>
          <li>
            <strong>Trilha de auditoria:</strong> mantida de forma imutável pelo tempo necessário à
            segurança e à comprovação de responsabilidade.
          </li>
          <li>
            <strong>Após o encerramento da assinatura:</strong> a empresa tem um período para
            exportar seus dados; depois disso, eles são eliminados ou anonimizados, exceto o que
            precisar ser guardado por obrigação legal.
          </li>
        </ul>
      </>
    ),
  },
  {
    id: 'direitos',
    t: 'Seus direitos',
    corpo: (
      <>
        <p>O art. 18 da LGPD garante a você, a qualquer momento e sem custo, o direito de:</p>
        <ul>
          <li>
            confirmar se tratamos dados seus e <strong>acessar</strong> esses dados;
          </li>
          <li>
            <strong>corrigir</strong> dados incompletos, inexatos ou desatualizados;
          </li>
          <li>
            pedir <strong>anonimização, bloqueio ou eliminação</strong> de dados desnecessários,
            excessivos ou tratados em desconformidade com a lei;
          </li>
          <li>
            solicitar a <strong>portabilidade</strong> dos dados a outro fornecedor;
          </li>
          <li>
            pedir a <strong>eliminação</strong> dos dados tratados com base em consentimento;
          </li>
          <li>
            saber com quais entidades <strong>compartilhamos</strong> seus dados;
          </li>
          <li>
            <strong>revogar o consentimento</strong> a qualquer momento, e ser informado do que isso
            implica;
          </li>
          <li>
            <strong>opor-se</strong> a um tratamento feito com base em legítimo interesse;
          </li>
          <li>
            pedir a <strong>revisão</strong> de decisões tomadas só por tratamento automatizado,
            como a formação do perfil de consumo, e saber os critérios usados (art. 20).
          </li>
        </ul>
        <p>
          Para exercer qualquer um deles, escreva para <strong>{CONTATO}</strong>. Respondemos em
          até <strong>15 dias</strong>. Podemos pedir informações que confirmem a sua identidade — é
          uma proteção contra alguém se passar por você.
        </p>
        <div className="nota">
          Se o dado pertence a uma empresa que usa o Regem (por exemplo, seu registro de ponto ou
          seu histórico de pedidos numa loja), encaminhamos a solicitação a ela, que é a
          controladora, e acompanhamos o atendimento.
        </div>
        <p>
          <strong>Como pedir a exclusão dos seus dados</strong> — vale também para quem usa os apps
          Regem Entregador, Regem Atendimento e Mister. No Mister, a própria pessoa apaga na hora, no
          app, os aparelhos, os ajustes e as respostas que denunciou. Para o resto:
        </p>
        <ol>
          <li>
            Escreva para <strong>{CONTATO}</strong> pedindo a exclusão, com o seu nome, a empresa
            em que você trabalha ou a loja em que comprou e, se tiver, o usuário do app.
          </li>
          <li>
            Confirmamos que o pedido é seu e, quando o dado é da empresa, encaminhamos a ela.
          </li>
          <li>
            Respondemos em até 15 dias. O que pode ser apagado é apagado ou anonimizado; ficam só os
            registros que a lei manda guardar ou que comprovam o que foi feito — como o ponto, os
            documentos fiscais e a trilha de auditoria —, pelos prazos de “Por quanto tempo
            guardamos”.
          </li>
        </ol>
      </>
    ),
  },
  {
    id: 'seguranca',
    t: 'Como protegemos',
    corpo: (
      <>
        <ul>
          <li>Tráfego criptografado em trânsito (HTTPS) em todos os acessos.</li>
          <li>Senhas guardadas com hash — nem nós conseguimos lê-las.</li>
          <li>
            Separação rigorosa por empresa: nenhuma consulta ao banco roda sem o filtro da empresa
            dona do dado.
          </li>
          <li>
            Controle de acesso por perfil aplicado no servidor: um perfil sem permissão não recebe o
            dado, não apenas deixa de ver a tela.
          </li>
          <li>
            Trilha de auditoria imutável de toda alteração relevante, com autor, ação, origem e
            horário.
          </li>
          <li>Limites de requisição e proteção contra tentativas de invasão e força bruta.</li>
        </ul>
        <p>
          Nenhum sistema é imune a incidentes. Se ocorrer um incidente de segurança que possa
          acarretar risco relevante aos titulares, comunicaremos os afetados e a{' '}
          <strong>Autoridade Nacional de Proteção de Dados (ANPD)</strong> nos prazos da lei.
        </p>
      </>
    ),
  },
  {
    id: 'cookies',
    t: 'Cookies e armazenamento no navegador',
    corpo: (
      <>
        <p>
          Usamos apenas os cookies necessários para o funcionamento: o que mantém você conectado
          após o login e os que guardam preferências da interface. Eles não servem para publicidade
          nem para acompanhar sua navegação em outros sites.
        </p>
        <p>
          Bloquear esses cookies no navegador impede o login de funcionar, já que é neles que a
          sessão se apoia.
        </p>
        <p>
          No cardápio digital, quando a loja mede os próprios anúncios, o navegador guarda de onde a
          pessoa chegou só enquanto a aba estiver aberta. Ao fechar a aba, o dado some.
        </p>
      </>
    ),
  },
  {
    id: 'alteracoes',
    t: 'Alterações nesta política',
    corpo: (
      <>
        <p>
          Podemos atualizar este documento para refletir mudanças no serviço ou na legislação. A
          data de revisão no topo sempre indica a versão vigente. Quando a mudança for relevante,
          avisamos as empresas assinantes pelos canais de contato cadastrados antes de ela passar a
          valer.
        </p>
      </>
    ),
  },
];

export default function PrivacidadePage() {
  return (
    <div className="pv">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <header>
        <Link className="logo" href="/">
          <RegemMark className="h-8 w-8 text-[#F2F5F9]" /> Regem
        </Link>
        <nav>
          <a href="/">Início</a>
          <Link href="/como-funciona">Como funciona</Link>
          <Link className="btn" href="/criar-conta">
            Testar grátis
          </Link>
        </nav>
      </header>

      <div className="hero">
        <div className="eyebrow">Privacidade &amp; LGPD</div>
        <h1>Política de Privacidade</h1>
        <p className="lead">
          O que o Regem faz com dados pessoais, por que faz, por quanto tempo guarda e como você
          pede para mudar isso.
        </p>
        <div className="selo">Última atualização: {ATUALIZADO_EM}</div>
      </div>

      <div className="wrap">
        <div className="sumario">
          <h2>Nesta página</h2>
          <ol>
            {SECOES.map((s) => (
              <li key={s.id}>
                <a href={`#${s.id}`}>{s.t}</a>
              </li>
            ))}
          </ol>
        </div>

        {SECOES.map((s, i) => (
          <section key={s.id}>
            <h2 id={s.id}>
              <span className="n">{String(i + 1).padStart(2, '0')}</span>
              {s.t}
            </h2>
            {s.corpo}
          </section>
        ))}

        <div className="contato">
          <h2 style={{ fontSize: 18, margin: '0 0 12px' }}>Encarregado de dados (DPO)</h2>
          <p>
            Dúvidas sobre esta política, pedidos de acesso, correção ou exclusão de dados, ou
            qualquer assunto de privacidade:
          </p>
          <p>
            <a href={`mailto:${CONTATO}`}>{CONTATO}</a>
          </p>
          <p style={{ marginBottom: 0, fontSize: 14, color: '#9FB2C8' }}>
            {RAZAO_SOCIAL} ({NOME_FANTASIA}){CNPJ ? ` · CNPJ ${CNPJ}` : ''} — desenvolvedora e
            operadora do Regem. {ENDERECO}.
          </p>
        </div>
      </div>

      <footer>Regem · no comando de todo o negócio — do balcão ao balanço</footer>
    </div>
  );
}
