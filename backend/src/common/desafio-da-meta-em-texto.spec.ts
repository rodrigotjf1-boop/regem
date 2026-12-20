import { HEADERS_METADATA } from '@nestjs/common/constants';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InstagramPublicoController } from '../modules/instagram/instagram.controller';
import { MessengerPublicoController } from '../modules/messenger/messenger.controller';
import { WhatsappCloudController } from '../modules/whatsapp/whatsapp-cloud.controller';

// A Meta confere o endereço do aviso mandando um texto e esperando o MESMO texto de volta. Essa resposta sai como texto
// puro: sem o cabeçalho, o servidor a entrega como página (text/html), e o que veio na URL viraria página.
describe('o desafio da Meta volta em texto puro', () => {
  it.each([
    ['Instagram', InstagramPublicoController],
    ['Messenger', MessengerPublicoController],
    ['WhatsApp', WhatsappCloudController],
  ])('%s', (_nome, controlador) => {
    const cabecalhos = Reflect.getMetadata(HEADERS_METADATA, controlador.prototype.verificar) ?? [];
    expect(cabecalhos).toContainEqual({ name: 'Content-Type', value: 'text/plain; charset=utf-8' });
  });

  it('toda porta que devolve o desafio está na lista acima', () => {
    const raiz = join(__dirname, '..', 'modules');
    const achados = (readdirSync(raiz, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.controller.ts') && readFileSync(join(raiz, f), 'utf8').includes('hub.challenge'))
      .map((f) => f.replace(/\\/g, '/').split('/').pop())
      .sort();
    expect(achados).toEqual(['instagram.controller.ts', 'messenger.controller.ts', 'whatsapp-cloud.controller.ts']);
  });
});
