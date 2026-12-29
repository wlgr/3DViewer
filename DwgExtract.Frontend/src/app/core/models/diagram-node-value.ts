export type DiagramNodeTargetStatus = 'unassigned' | 'noData' | 'noTargets' | 'noMatch' | 'matched';

export interface IDiagramNodeTargetDetail {
    id: string;
    operator: string;
    value1: number;
    value2: number | null;
    color: string | null;
    classification: string | null;
    condition: string;
    scope: string;
    startDate: string;
    endDate: string;
    isMatch: boolean;
}

export interface IDiagramNodeValue {
    id: string;
    value: string;
    date: string;
    color: string;
    target: string;
    comments: string | null;
    targetStatus?: DiagramNodeTargetStatus;
    targetParameterId?: string | null;
    targetParameterName?: string | null;
    targetUnit?: string | null;
    targetDetail?: IDiagramNodeTargetDetail | null;
    targetScale?: IDiagramNodeTargetDetail[];
}
