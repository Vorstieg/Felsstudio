import * as THREE from 'three';
import { computeReferencedBoundingBox } from '$lib/assets/js/dem-carve.ts';
import type { Point3, TopoCluster } from '$lib/state/clustering-types.ts';

function estimateOutwardDirectionLocal(
	chain: readonly TopoCluster[],
	downLocal: THREE.Vector3
): THREE.Vector3 {
	const dir = new THREE.Vector3();
	for (const cluster of chain) {
		for (const hit of cluster.members || []) {
			const ray = new THREE.Vector3(...hit.cam_pos).sub(new THREE.Vector3(...hit.pos));
			if (ray.lengthSq() > 1e-6) dir.add(ray.normalize());
		}
		if (dir.lengthSq() > 1e-4) break;
	}
	// Project orthogonal to vertical axis so the ray probes horizontally into the rock face.
	dir.addScaledVector(downLocal, -dir.dot(downLocal));
	if (dir.lengthSq() < 1e-6) {
		// Fallback perpendicular to downLocal
		const fallback = Math.abs(downLocal.z) < 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
		dir.copy(fallback).addScaledVector(downLocal, -fallback.dot(downLocal));
	}
	return dir.normalize();
}

/**
 * Extends a bolt chain downward from its lowest detected bolt onto the 3D rock mesh
 * until reaching the ground surface or the bottom edge of the rock wall.
 * Returns full `points3D` in model-local coordinates: `[groundStart, ...intermediate?, ...chainAnchors]`.
 */
export function extendChainToGround(
	chain: readonly TopoCluster[],
	mesh: THREE.Object3D | null | undefined,
	modelMatrix: THREE.Matrix4
): Point3[] {
	const basePoints = chain.map((c): Point3 => [...c.anchor]);
	if (!mesh || chain.length < 2) return basePoints;

	const invMatrix = modelMatrix.clone().invert();
	const upWorld = new THREE.Vector3(0, 1, 0);
	const downWorld = new THREE.Vector3(0, -1, 0);
	const downLocal = downWorld.clone().transformDirection(invMatrix).normalize();
	const outwardLocal = estimateOutwardDirectionLocal(chain, downLocal);
	const outwardWorld = outwardLocal.clone().transformDirection(modelMatrix).normalize();
	const inwardLocal = outwardLocal.clone().negate();

	// Compute world-space lowest Y of the referenced mesh vertices
	const localBox = computeReferencedBoundingBox(mesh);
	if (localBox.isEmpty()) return basePoints;
	const worldBox = localBox.clone().applyMatrix4(modelMatrix);

	const p0Local = new THREE.Vector3(...chain[0].anchor);
	const p0World = p0Local.clone().applyMatrix4(modelMatrix);
	const maxDropMeters = Math.min(15, Math.max(0, p0World.y - worldBox.min.y));
	if (maxDropMeters < 0.3) return basePoints;

	const raycaster = new THREE.Raycaster();
	const stepSize = 0.5;
	const probeStandOff = 4.0;
	const maxProbeDist = 10.0;

	const tracedLocal: THREE.Vector3[] = [];
	let lastWorldPoint = p0World.clone();

	for (let drop = stepSize; drop <= maxDropMeters + 0.01; drop += stepSize) {
		// 1. Check for a horizontal ground surface directly beneath a point slightly in front of the wall.
		const downOriginWorld = lastWorldPoint.clone().addScaledVector(outwardWorld, 0.35);
		const downOriginLocal = downOriginWorld.clone().applyMatrix4(invMatrix);
		raycaster.set(downOriginLocal, downLocal);
		raycaster.near = 0.05;
		raycaster.far = stepSize * 2.2;
		const downHits = raycaster.intersectObject(mesh, true);
		if (downHits.length > 0 && downHits[0].face) {
			const normalWorld = downHits[0].face.normal
				.clone()
				.transformDirection(downHits[0].object.matrixWorld)
				.transformDirection(modelMatrix)
				.normalize();
			if (Math.abs(normalWorld.dot(upWorld)) > 0.72) {
				tracedLocal.push(downHits[0].point.clone());
				break;
			}
		}

		// 2. Probe horizontally into the rock face at this lower elevation.
		const probeTargetWorld = new THREE.Vector3(p0World.x, p0World.y - drop, p0World.z);
		const probeOriginWorld = probeTargetWorld.clone().addScaledVector(outwardWorld, probeStandOff);
		const probeOriginLocal = probeOriginWorld.clone().applyMatrix4(invMatrix);
		raycaster.set(probeOriginLocal, inwardLocal);
		raycaster.near = 0.05;
		raycaster.far = maxProbeDist;
		const faceHits = raycaster.intersectObject(mesh, true);
		if (faceHits.length === 0) {
			// Reached the bottom edge of the rock mesh.
			break;
		}
		const hitLocal = faceHits[0].point.clone();
		const hitWorld = hitLocal.clone().applyMatrix4(modelMatrix);
		// Reject wild hits far behind/in front of the previous surface point
		if (hitWorld.distanceTo(lastWorldPoint) > 3.5) break;
		tracedLocal.push(hitLocal);
		lastWorldPoint = hitWorld;
	}

	if (tracedLocal.length === 0) return basePoints;

	// Keep the bottommost ground point plus any intermediate point that deviates > 0.35m from the straight line.
	const groundStart = tracedLocal[tracedLocal.length - 1];
	const groundSegment: THREE.Vector3[] = [groundStart];
	if (tracedLocal.length > 2) {
		const line = new THREE.Line3(groundStart, p0Local);
		const closest = new THREE.Vector3();
		let maxDev = 0;
		let bestMid: THREE.Vector3 | null = null;
		for (let i = 0; i < tracedLocal.length - 1; i++) {
			line.closestPointToPoint(tracedLocal[i], true, closest);
			const dev = closest.distanceTo(tracedLocal[i]);
			if (dev > maxDev) {
				maxDev = dev;
				bestMid = tracedLocal[i];
			}
		}
		if (bestMid && maxDev > 0.35) {
			groundSegment.push(bestMid);
		}
	}

	// Ensure the ground point isn't practically identical to the first bolt
	if (groundStart.distanceTo(p0Local) < 0.25) return basePoints;

	return [
		...groundSegment.map((pt): Point3 => [pt.x, pt.y, pt.z]),
		...basePoints
	];
}
