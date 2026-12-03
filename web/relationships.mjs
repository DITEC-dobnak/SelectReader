export function sequenceOwners(relations) {
  return relations.filter(r => r.role === '_Ent2_ObjectSequenceDiagram_To_ParentOSD').map(r => r.item);
}

export function sequenceProbes(relations) {
  return relations.filter(r => r.item.nativeClass === '_Ent2_OSDProbe' && r.role.endsWith('_To_OSDProbe')).map(r => r.item);
}

const categories = [
  ['Business Motivation Model', /^(?:BMD|BMM)/],
  ['BPMN', /^BPMN/],
  ['Business Process Model', /^(?:BPD|ActionState|BusinessProcess|BusinessTransition|ComplexProcess|ProcessBreak)/],
  ['Requirements', /^Requirement$/],
  ['Use Case Model', /^(?:Actor|UCD|UseCase)/],
  ['Class Model', /^(?:Association|Attribute|Class|Dependency|Generalization|Operation|Package|Parameter|Role|Specialization|Typedef)/],
  ['Object Interaction Model', /^(?:OCD|OSD|ObjectCollaborationDiagram|ObjectSequenceDiagram)/],
  ['Activity Model', /^(?:AD|ActivityDiagram)/],
  ['State Model', /^(?:SD|State|StateDiagram|SynchronizationBar|Transition)/],
  ['Components', /^SCM/],
  ['Logical Data Model', /^(?:LogicalEntity|LogicalRelationship)/],
  ['Physical Data Model', /^(?:Column|Database|EntityAttribute|EntityRelationshipsDiagram|Index|JoinColumn|JoinEntity|Relationship|StoredProcedure|Table|TableRelationshipsDiagram|Tablespace|Trigger|View|ViewColumn)/],
  ['Global Items', /.*/],
];

const relationLabels = new Map([
  ['_Ent2_DependentRequirement_To_DependeeRequirement', 'Dependee Requirements'],
  ['_Ent2_DependeeRequirement_To_DependentRequirement', 'Dependent Requirements'],
  ['_Ent2_Dependent_To_DependencyStart', 'Dependent Requirements'],
  ['_Ent2_SourceItem_To_TargetRequirement', 'Sourcing Items'],
  ['_Ent2_TargetRequirement_To_SourceItem', 'Sourcing Items'],
  ['_Ent2_SourceRequirement_To_ImplementingItem', 'Implementing Items'],
  ['_Ent2_ImplementingItem_To_SourceRequirement', 'Implementing Items'],
]);
const relationOrder = new Map([
  ['Dependent Requirements', 0],
  ['Sourcing Items', 1],
  ['Implementing Items', 2],
]);

const ignoredRoles = /_To_(?:Container|Dictionary|Diagrams)$/;
const cleanClass = value => String(value ?? '').replace(/^_Ent2_/, '');

export function groupRelationshipCategories(relations = []) {
  const grouped = new Map(categories.map(([name]) => [name, new Map()]));
  for (const { role, item } of relations) {
    if (!item?.id || !item.nativeClass) continue;
    const type = cleanClass(item.nativeClass);
    const category = categories.find(([, pattern]) => pattern.test(type))?.[0] ?? 'Global Items';
    grouped.get(category).set(item.id, item);
  }
  return categories.map(([name]) => ({
    name,
    items: [...grouped.get(name).values()].sort((a, b) =>
      a.name.localeCompare(b.name, 'sk') || a.id.localeCompare(b.id)),
  }));
}

export function groupRelationshipChildren(relations = [], ancestors = new Set()) {
  const direct = new Map();
  const groups = new Map();
  for (const { role, item } of relations) {
    if (!role || !item?.id || !item.nativeClass || ancestors.has(item.id) || ignoredRoles.test(role)) continue;
    if (role.startsWith('_Ent2_Container_To_')) {
      direct.set(item.id, item);
      continue;
    }
    if (!groups.has(role)) groups.set(role, new Map());
    groups.get(role).set(item.id, item);
  }
  const sorted = items => [...items.values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'sk') || a.id.localeCompare(b.id));
  return {
    direct: sorted(direct),
    groups: [...groups].map(([role, items]) => ({
      role,
      name: relationLabels.get(role) ?? role.replace(/^_Ent2_/, '').replace(/_To_/g, ' → '),
      items: sorted(items),
    })).sort((a, b) => (relationOrder.get(a.name) ?? 10) - (relationOrder.get(b.name) ?? 10) ||
      a.name.localeCompare(b.name, 'sk') || a.role.localeCompare(b.role)),
  };
}
