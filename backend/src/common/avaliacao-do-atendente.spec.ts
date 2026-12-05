import {
  INSTANCIA_DA_AVALIACAO,
  ID_DA_EMPRESA_DE_AVALIACAO,
  caminhoDaAvaliacao,
  comColetorDaAvaliacao,
  ehEmpresaDeAvaliacao,
  instanciaDoCaminho,
  responderPelaAvaliacao,
  saidaDoCorpo,
  type SaidaDaAvaliacao,
} from './avaliacao-do-atendente';

// Q1, AV-2: o canal da avaliação NUNCA envia — o transporte reconhece a instância da empresa de avaliação e guarda a mensagem na
// conversa da rodada (ou descarta, fora dela).
describe('o canal da avaliação do atendente', () => {
  const caminho = (rota: string, inst = INSTANCIA_DA_AVALIACAO) => `/message/${rota}/${encodeURIComponent(inst)}`;

  it('a empresa e a instância: ids fixos, sem leitura', () => {
    expect(ID_DA_EMPRESA_DE_AVALIACAO).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    expect(ehEmpresaDeAvaliacao(ID_DA_EMPRESA_DE_AVALIACAO)).toBe(true);
    expect(ehEmpresaDeAvaliacao('00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(ehEmpresaDeAvaliacao(null)).toBe(false);
  });

  it('o caminho da Evolution: só a instância da avaliação', () => {
    expect(instanciaDoCaminho(caminho('sendText'))).toBe(INSTANCIA_DA_AVALIACAO);
    expect(caminhoDaAvaliacao(caminho('sendText'))).toBe(true);
    expect(caminhoDaAvaliacao(`/chat/sendPresence/${INSTANCIA_DA_AVALIACAO}`)).toBe(true);
    expect(caminhoDaAvaliacao(caminho('sendText', 'mister-burger-ab12cd'))).toBe(false);
    expect(caminhoDaAvaliacao('/instance/fetchInstances')).toBe(false);
  });

  it('o que o corpo levava, legível', () => {
    expect(saidaDoCorpo(caminho('sendText'), JSON.stringify({ number: '5521900000001', text: 'Oi!' }))).toMatchObject({ tipo: 'texto', numero: '5521900000001', texto: 'Oi!' });
    expect(saidaDoCorpo(caminho('sendPoll'), { number: 'x', name: 'Confere?', values: ['Pode registrar', 'Quero mudar algo'] })).toMatchObject({
      tipo: 'opcoes',
      texto: 'Confere?',
      opcoes: ['Pode registrar', 'Quero mudar algo'],
    });
    expect(saidaDoCorpo(caminho('sendWhatsAppAudio'), { number: 'x', audio: 'base64' })).toMatchObject({ tipo: 'audio', texto: '[o atendente mandaria um áudio]' });
    expect(saidaDoCorpo(caminho('sendText'), 'não é json')).toMatchObject({ tipo: 'texto', numero: null, texto: '' });
  });

  it('dentro da vez da avaliação, a mensagem fica na conversa; fora, é descartada; nada vai à rede', async () => {
    const saidas: SaidaDaAvaliacao[] = [];
    const r = await comColetorDaAvaliacao(saidas, async () => {
      const res = responderPelaAvaliacao(caminho('sendText'), JSON.stringify({ number: '5521900000001', text: 'Pronto!' }));
      responderPelaAvaliacao(`/chat/sendPresence/${INSTANCIA_DA_AVALIACAO}`, JSON.stringify({ number: '5521900000001', presence: 'composing' }));
      return res;
    });
    expect(r.status).toBe(201);
    expect(((await r.json()) as any).key.id).toMatch(/^avaliacao-/);
    expect(saidas.map((s) => s.texto)).toEqual(['Pronto!']); // a presença ("digitando") não entra na conversa
    // fora da vez (uma rotina que roda sozinha): a resposta é a mesma, nada é guardado
    const fora = responderPelaAvaliacao(caminho('sendText'), JSON.stringify({ number: '1', text: 'x' }));
    expect(fora.status).toBe(201);
    expect(saidas).toHaveLength(1);
  });
});
