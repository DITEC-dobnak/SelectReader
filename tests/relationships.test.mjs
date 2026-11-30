import test from 'node:test';
import assert from 'node:assert/strict';
import { groupRelationshipCategories, groupRelationshipChildren } from '../web/relationships.mjs';

const item = (id, nativeClass, name = id) => ({ id, nativeClass, name });
const relation = (role, value) => ({ role, item: value });

test('relationship root groups objects into Architect model areas and retains empty folders', () => {
  const categories = groupRelationshipCategories([
    relation('_Ent2_Container_To_ScopedRequirement', item('req', '_Ent2_Requirement', 'Požiadavka')),
    relation('_Ent2_Container_To_ClassDiagram', item('diagram', '_Ent2_ClassDiagram', 'Triedy')),
    relation('_Ent2_Container_To_BPMNDiagram', item('bpmn', '_Ent2_BPMNDiagram', 'Proces')),
  ]);
  assert.deepEqual(categories.map(({ name }) => name), [
    'Business Motivation Model', 'BPMN', 'Business Process Model', 'Requirements',
    'Use Case Model', 'Class Model', 'Object Interaction Model', 'Activity Model',
    'State Model', 'Components', 'Logical Data Model', 'Physical Data Model', 'Global Items',
  ]);
  assert.deepEqual(categories.find(({ name }) => name === 'Requirements').items.map(({ id }) => id), ['req']);
  assert.deepEqual(categories.find(({ name }) => name === 'Class Model').items.map(({ id }) => id), ['diagram']);
});

test('relationship children preserve containment trees, label requirement links, and stop cycles', () => {
  const parent = item('parent', '_Ent2_Requirement', 'Root');
  const nested = item('child', '_Ent2_Requirement', 'Child');
  const dependent = item('dependent', '_Ent2_Requirement', 'Dependent');
  const implementation = item('implementation', '_Ent2_ObjectSequenceDiagram', 'Implementer');
  const children = groupRelationshipChildren([
    relation('_Ent2_Container_To_ScopedRequirement', nested),
    relation('_Ent2_ScopedRequirement_To_Container', parent),
    relation('_Ent2_DependeeRequirement_To_DependentRequirement', dependent),
    relation('_Ent2_SourceRequirement_To_ImplementingItem', implementation),
  ], new Set([parent.id]));
  assert.deepEqual(children.direct.map(({ id }) => id), ['child']);
  assert.deepEqual(children.groups.map(({ name, items }) => [name, items.map(({ id }) => id)]), [
    ['Dependent Requirements', ['dependent']],
    ['Implementing Items', ['implementation']],
  ]);
  assert.deepEqual(groupRelationshipChildren([
    relation('_Ent2_DependentRequirement_To_DependeeRequirement', item('dependee', '_Ent2_Requirement')),
  ]).groups.map(({ name, items }) => [name, items.map(({ id }) => id)]), [
    ['Dependee Requirements', ['dependee']],
  ]);
  assert.deepEqual(groupRelationshipChildren([
    relation('_Ent2_Container_To_ScopedRequirement', parent),
  ], new Set([parent.id])).direct, []);
});
