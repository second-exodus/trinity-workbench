import { t } from './i18n.js';

export function mcpDescription(server) {
  return server.origin === 'trinity' && server.id === 'trinity'
    ? t('mcp.trinity.description')
    : server.description;
}
