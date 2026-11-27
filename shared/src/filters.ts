export const categories = {
    kind: ['hostname', 'wildcard', 'url'],
    scope: [],
    hostname: [],
    wildcardBase: [],
    producer: ['subdominer', 'urleech', 'probator', 'merged', 'unknown'],
    provider: [],
    scheme: ['http', 'https'],
    dnsState: ['success', 'error', 'skipped', 'unobserved'],
    httpState: ['success', 'error', 'skipped', 'unobserved'],
    httpsState: ['success', 'error', 'skipped', 'unobserved'],
    httpStatus: [],
    httpsStatus: [],
    evidenceStatus: []
} as const

export const selections = {
    hasParameters: ['yes', 'no'],
    parameterMode: ['exact', 'contains'],
    probeSource: ['any', 'direct', 'inherited', 'none'],
    tls: ['true', 'false', 'unknown'],
    protocol: ['http', 'https'],
    redirectCount: ['unknown']
} as const

export const textFilters = [
    'search',
    'identity',
    'parameterName',
    'parameterValue',
    'finalUrl',
    'title',
    'contentType',
    'createdFrom',
    'createdTo',
    'updatedFrom',
    'updatedTo',
    'lastSeenFrom',
    'lastSeenTo',
    'redirectMin',
    'redirectMax'
] as const

export type FilterKey =
    keyof typeof categories | keyof typeof selections | (typeof textFilters)[number]
export type Filters = Partial<Record<FilterKey, string[]>>
export const sortKeys = [
    'identity',
    'kind',
    'scope',
    'createdAt',
    'updatedAt',
    'lastSeenAt',
    'httpStatus',
    'httpsStatus'
] as const
export type Sort = { key: (typeof sortKeys)[number]; direction: 'asc' | 'desc' }
